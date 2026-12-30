#!/usr/bin/env python3
"""Rain radar nowcast for the weather site. Runs from cron on the server every 5 minutes.

  radar-collect.py          fetch the newest IMS rain-radar frames, estimate how the rain is moving from the last
                            25 minutes, and extrapolate the latest frame an hour ahead in 5-minute steps.
  radar-collect.py --local  the same, with DATA defaulting to ./radar-data (for trying it out on a laptop).
  radar-collect.py report [days]   how well the extrapolation did, by lead, from the verification log (default 30 days).

Source: the IMS radar page (ims.gov.il/he/radar_satellite) lists the frames of the last two hours, one every
5 minutes, as transparent 940x940 PNGs over a fixed box (the bounds the IMS site itself uses for its Leaflet
overlay, so the rows are linear in Web Mercator, not in latitude). Each pixel's colour is a rain rate on the
16-step colour bar listed alongside (0.1 to 200 mm/h); the colours between two steps are blends, so a colour is
read as the nearest point on the bar and its rate interpolated between the two steps (log scale).

Method (the usual "advection nowcast"): rain cells are assumed to keep moving as they moved in the last 15 minutes,
without growing or decaying. The motion is found by block matching (each ~50 km block of the newest frame against
the frame 15 minutes earlier, on a ~5 km grid), from up to three pairs of frames, then smoothed into a field so
different parts of the country can move differently. Each forecast step traces every cell back along that field
and reads the newest frame there. Good for half an hour, rough by an hour, and by two only for wide organised rain; showers that form or die out
are missed.

Writes into DATA (default /srv/static/weather-data):
  public/radar/now.json   {"time": newest frame (local "YYYY-MM-DDTHH:MM"), "issued": UTC, "status": "ok" | "off",
                           "grid": {"n", "s", "w", "e", "nx", "ny", "proj": "merc"}, "levels": [lower bound of each
                           level, mm/h], "colors": [IMS colour of each level], "step": 5,
                           "past": [{"t", "d"}, ...] the last hour of frames, oldest first, ending with the newest,
                           "fc": [{"t", "d"}, ...] 12 forecast frames, 5..60 minutes after "time",
                           "fc2": [{"t", "lead", "d"}, ...] the second hour every 15 minutes (75..120), which the page
                                  shows only while the last hour's 60-minute forecasts did well (see `recent_skill`),
                           "motion": {"kmh", "dir"} the typical motion (dir: degrees the rain moves towards, 0 = north),
                           "stability": optional grid of [30, 60 min] directional consistency percentages or null,
                           "hind": {"lead": 30, "d"} the forecast made 30 minutes ago for the newest frame (see `hind`),
                           "skill": how the extrapolation did in the last hour (see `recent_skill`)}
                          d is run-length coded, row by row from the north-west corner: [level, count, level, count,
                          ...] with level 0 = dry and k = at least levels[k-1] mm/h.
  public/radar/verify/<YYYY-MM>.jsonl   the verification log: one line per new frame with rain over Israel, scoring the
                          forecasts made 10, 20, 30, 45 and 60 minutes earlier against it (see `verify`).
  raw/radar-fc/<YYYYMMDDHHMM>.json.gz   those leads of each forecast, kept 3 hours, for the verification.
  raw/radar/<YYYYMMDDHHMM>.json.gz   decoded frames (rain rate per cell, mm/h x 100), kept 6 hours, so each run
                          downloads only the new frames.
public/ is served at https://numbersguys.com/weather/ims/ (deploy.sh links it into each release).
Data: Israel Meteorological Service, which is not responsible for this processing or forecast.
Python 3 standard library only.
"""
import contextlib, datetime as dt, fcntl, gzip, json, math, os, struct, sys, time, urllib.request, zlib

LOCAL = '--local' in sys.argv
DATA = os.environ.get('IMS_DATA', './radar-data' if LOCAL else '/srv/static/weather-data')
UA = {'User-Agent': 'Mozilla/5.0 (compatible; weather-compare/1.0)'}
LIST_URL = 'https://ims.gov.il/he/radar_satellite'
FILE_BASE = 'https://ims.gov.il'
# The bounds of the IMSRadar PNG, from the IMS site's own map (radar-satellite.events.js, RADAR_IMAGE_BOUNDS).
BOX = {'n': 34.5318966003582659, 's': 29.4468656950938161, 'w': 31.7662931774178858, 'e': 37.864813247553009}
CELL = 4          # pixels per grid cell (about 2.4 km)
STEP = 5          # minutes between frames
LEADS = 24        # forecast steps (two hours; now.json has the first hour every 5 minutes, the second every LONG_STEP)
FC_LEADS = 12     # steps in now.json's "fc"
LONG_STEP = 15    # minutes between the "fc2" frames (65..120 minutes)
PAST = 12         # past frames kept in now.json besides the newest (an hour)
PAIR = 15         # minutes between the two frames of a motion pair
BLOCK, STRIDE, SEARCH = 10, 5, 7   # motion: block and stride in coarse cells (2 cells each), search +-SEARCH per PAIR
KEEP_H = 6

# Verification: each new frame is the truth for the forecasts issued VLEADS minutes before it. Scored over central
# and southern Israel with its coast (where the site's users are and the radar sees well), at two rain rates, cell by
# cell (hits / misses / false alarms) and as the fraction of wet cells in a square of WINS cells around each cell
# (Fractions Skill Score: a shower forecast a few km off still counts). "Persistence", the frame at issue time taken
# as the forecast, is scored the same way: the extrapolation is only worth something where it beats it.
VLEADS = (10, 20, 30, 45, 60, 90, 120)   # minutes
VTHR = (0.2, 1.0)                  # mm/h
VWINS = (5, 11)                    # cells: about 12 and 26 km
VBOX = {'n': 33.4, 's': 30.8, 'w': 34.0, 'e': 35.9}
FC_KEEP_H = 3


def get(url, tries=3):
    for a in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except Exception as e:
            if a == tries - 1: raise
            print('retry', url, e, file=sys.stderr); time.sleep(5 * (a + 1))


def save(path, obj, gz=False):
    """Write atomically, so nginx never serves half a file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    data = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
    with (gzip.open if gz else open)(tmp, 'wb') as f: f.write(data)
    os.replace(tmp, path)


@contextlib.contextmanager
def locked():
    """A slow run (IMS slow to answer) must not overlap the next one."""
    os.makedirs(DATA, exist_ok=True)
    with open(f'{DATA}/.radar.lock', 'w') as f:
        try: fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: sys.exit('another radar run is still going')
        yield


# ---------- PNG (8-bit palette, as IMS writes them) ----------

def read_png(b):
    """-> (width, height, rows of palette indices, palette [(r, g, b, a)])."""
    if b[:8] != b'\x89PNG\r\n\x1a\n': raise ValueError('not a PNG')
    pos, idat, pal, trns, w = 8, [], [], b'', 0
    while pos < len(b):
        n, typ = struct.unpack('>I4s', b[pos:pos + 8]); body = b[pos + 8:pos + 8 + n]; pos += 12 + n
        if typ == b'IHDR':
            w, h, depth, ctype, _, _, inter = struct.unpack('>IIBBBBB', body)
            if (depth, ctype, inter) != (8, 3, 0): raise ValueError(f'unexpected PNG format {depth}/{ctype}/{inter}')
        elif typ == b'PLTE': pal = [tuple(body[i:i + 3]) for i in range(0, len(body), 3)]
        elif typ == b'tRNS': trns = body
        elif typ == b'IDAT': idat.append(body)
        elif typ == b'IEND': break
    pal = [c + (trns[i] if i < len(trns) else 255,) for i, c in enumerate(pal)]
    raw, rows, prev = zlib.decompress(b''.join(idat)), [], bytearray(w)
    for y in range(h):
        i = y * (w + 1); f = raw[i]; line = bytearray(raw[i + 1:i + 1 + w])
        if f == 1:
            for x in range(1, w): line[x] = (line[x] + line[x - 1]) & 255
        elif f == 2:
            line = bytearray((a + c) & 255 for a, c in zip(line, prev))
        elif f == 3:
            line[0] = (line[0] + (prev[0] >> 1)) & 255
            for x in range(1, w): line[x] = (line[x] + ((line[x - 1] + prev[x]) >> 1)) & 255
        elif f == 4:
            line[0] = (line[0] + prev[0]) & 255
            for x in range(1, w):
                a, c, d = line[x - 1], prev[x], prev[x - 1]
                p = a + c - d; pa, pb, pc = abs(p - a), abs(p - c), abs(p - d)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else c if pb <= pc else d)) & 255
        rows.append(line); prev = line
    return w, h, rows, pal


# ---------- colours -> mm/h ----------

def colour_bar(items):
    """IMS colour bar -> [(mm/h, (r, g, b))], lightest rain first."""
    bar = sorted((float(it['mark']), it['color']) for it in items.values())
    return [(m, tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))) for m, c in bar]


def rate_of(rgb, bar):
    """Rain rate of a colour: the nearest point on the colour bar (blends between two steps included)."""
    best = (1e9, 0.0)
    for (m0, c0), (m1, c1) in zip(bar, bar[1:]):
        d = [b - a for a, b in zip(c0, c1)]; dd = sum(x * x for x in d) or 1
        t = max(0.0, min(1.0, sum((p - a) * x for p, a, x in zip(rgb, c0, d)) / dd))
        dist = sum((p - a - t * x) ** 2 for p, a, x in zip(rgb, c0, d))
        if dist < best[0]: best = (dist, math.exp(math.log(m0) + t * (math.log(m1) - math.log(m0))))
    return best[1] if best[0] < 60 ** 2 else 0.0   # far from every colour: a border or label, not rain


def decode(png, bar):
    """PNG -> grid of mean rain rate per CELLxCELL block, mm/h (rows from the north)."""
    w, h, rows, pal = read_png(png)
    lut = [rate_of(c[:3], bar) if c[3] else 0.0 for c in pal] + [0.0] * (256 - len(pal))
    nx, ny, k = w // CELL, h // CELL, CELL * CELL
    grid = []
    for cy in range(ny):
        acc = [0.0] * nx
        for r in rows[cy * CELL:(cy + 1) * CELL]:
            v = [lut[i] for i in r]
            for cx in range(nx): acc[cx] += sum(v[cx * CELL:(cx + 1) * CELL])
        grid.append([a / k for a in acc])
    return grid


# ---------- motion ----------

def tf(r):   # compresses heavy rain so a downpour doesn't dominate the matching
    return math.log10(1 + 10 * r)


def coarse(grid):
    ny, nx = len(grid) // 2, len(grid[0]) // 2
    return [[tf((grid[2 * y][2 * x] + grid[2 * y][2 * x + 1] + grid[2 * y + 1][2 * x] + grid[2 * y + 1][2 * x + 1]) / 4)
             for x in range(nx)] for y in range(ny)]


def match(cur, prev):
    """Block matching: [(y, x, dy, dx, weight)] in coarse cells, the block centre and how far its rain moved
    from prev to cur (PAIR minutes)."""
    ny, nx, out, wet = len(cur), len(cur[0]), [], 0.3
    for by in range(0, ny - BLOCK + 1, STRIDE):
        for bx in range(0, nx - BLOCK + 1, STRIDE):
            blk = [cur[y][bx:bx + BLOCK] for y in range(by, by + BLOCK)]
            nwet = sum(v > wet for row in blk for v in row)
            if nwet < 0.1 * BLOCK * BLOCK or nwet > 0.9 * BLOCK * BLOCK: continue   # empty, or all rain: no shape to follow
            cost = {}
            for dy in range(-SEARCH, SEARCH + 1):
                for dx in range(-SEARCH, SEARCH + 1):
                    s = n = 0
                    for j in range(BLOCK):
                        py = by + j - dy
                        if not 0 <= py < ny: continue
                        prow, crow = prev[py], blk[j]
                        for i in range(BLOCK):
                            px = bx + i - dx
                            if 0 <= px < nx: s += (crow[i] - prow[px]) ** 2; n += 1
                    if n > 0.6 * BLOCK * BLOCK: cost[dy, dx] = s / n
            if not cost: continue
            (dy, dx), c0 = min(cost.items(), key=lambda kv: kv[1])
            vals = sorted(cost.values()); med = vals[len(vals) // 2]
            if med <= 0 or c0 > 0.7 * med or abs(dy) == SEARCH or abs(dx) == SEARCH: continue   # flat or at the edge
            # sub-cell: a parabola through the minimum and its two neighbours on each axis
            def sub(a, b):
                return 0.5 * (a - b) / (a - 2 * c0 + b) if a is not None and b is not None and a - 2 * c0 + b > 0 else 0.0
            fy = sub(cost.get((dy - 1, dx)), cost.get((dy + 1, dx))); fx = sub(cost.get((dy, dx - 1)), cost.get((dy, dx + 1)))
            out.append((by + BLOCK / 2, bx + BLOCK / 2, dy + fy, dx + fx, nwet * (1 - c0 / med)))
    return out


def pair_matches(frames, t):
    prev = t - dt.timedelta(minutes=PAIR)
    return match(coarse(frames[t]), coarse(frames[prev])) if t in frames and prev in frames else []


def local_heading(vectors, y, x, speeds=None):
    """Local unit direction, excluding near-stationary and conflicting echoes. Coarse cells are ~5 km."""
    sy = sx = total = distance = 0
    for vy, vx, dy, dx, w in vectors:
        d2 = (vy - y) ** 2 + (vx - x) ** 2
        speed = math.hypot(dy, dx)
        if d2 > 12 ** 2 or speed < 0.5: continue
        weight = w * math.exp(-d2 / 72)
        sy += weight * dy / speed
        sx += weight * dx / speed
        distance += weight * speed
        total += weight
    length = math.hypot(sy, sx)
    if total < 20 or length < 0.65 * total: return None
    if speeds is not None: speeds.append(distance / total)
    return sy / length, sx / length


def stability_grid(pairs, ny, nx):
    """Circular resultant length (%) over consecutive 15-minute intervals, newest first."""
    def score(headings):
        if None in headings: return None
        return round(100 * math.hypot(*(sum(axis) for axis in zip(*headings))) / len(headings))

    if not pairs[0] or not pairs[1]: return None
    spacing = 2 * STRIDE
    rows, changes = [], []
    kmh = 2 * (BOX['n']-BOX['s']) * 111.2 / ny * 60 / PAIR
    for y in range(0, ny + spacing, spacing):
        row, change = [], []
        for x in range(0, nx + spacing, spacing):
            speeds = []
            headings = [local_heading(v, y / 2, x / 2, speeds) for v in pairs]
            change.append(None if None in headings[:2] else round(abs(speeds[0]-speeds[1])*kmh,1))
            recent = score(headings[:2])
            row.append([recent, score(headings)] if recent is not None else None)
        rows.append(row)
        changes.append(change)
    return {'spacing': spacing, 'rows': rows, 'speedChange': changes}


def motion_field(frames, latest=None):
    """frames: {time: fine grid}. -> (nodes, spacing, (global dy, dx)) with vectors in fine cells per STEP minutes,
    on a node grid every `spacing` fine cells; None when there is too little rain to tell."""
    times = sorted(frames)
    vecs = []
    for t in times[-3:]:
        vecs += latest if t == times[-1] and latest is not None else pair_matches(frames, t)
    if sum(v[4] for v in vecs) < 20: return None
    k = 2 * STEP / PAIR   # coarse cells per PAIR -> fine cells per STEP
    # the typical motion: weighted median of each component
    def wmed(i):
        s = sorted((v[i], v[4]) for v in vecs); half, acc = sum(w for _, w in s) / 2, 0
        for x, w in s:
            acc += w
            if acc >= half: return x
    g = (wmed(2) * k, wmed(3) * k)
    # drop vectors far from the typical one (a block matched to the wrong cell), then smooth into a field
    lim = max(3.0, 0.8 * math.hypot(wmed(2), wmed(3)))
    vecs = [v for v in vecs if math.hypot(v[2] - wmed(2), v[3] - wmed(3)) <= lim]
    ny, nx = len(next(iter(frames.values()))), len(next(iter(frames.values()))[0])
    sp, L = 10, 12.0   # node every 10 fine cells; smoothing length in coarse cells (~60 km)
    nodes = []
    for y in range(0, ny + sp, sp):
        row = []
        for x in range(0, nx + sp, sp):
            cy, cx = y / 2, x / 2
            sw, sy, sx = 2.0, 2.0 * g[0] / k, 2.0 * g[1] / k   # the typical motion, so empty regions get it
            for vy, vx, dy, dx, w in vecs:
                ww = w * math.exp(-((vy - cy) ** 2 + (vx - cx) ** 2) / L ** 2)
                sw += ww; sy += ww * dy; sx += ww * dx
            row.append((round(sy / sw * k, 3), round(sx / sw * k, 3)))
        nodes.append(row)
    return nodes, sp, g


def interp_v(nodes, sp, y, x):
    fy, fx = min(max(y / sp, 0), len(nodes) - 1.001), min(max(x / sp, 0), len(nodes[0]) - 1.001)
    iy, ix = int(fy), int(fx); ty, tx = fy - iy, fx - ix
    a, b, c, d = nodes[iy][ix], nodes[iy][ix + 1], nodes[iy + 1][ix], nodes[iy + 1][ix + 1]
    return tuple((1 - ty) * ((1 - tx) * a[i] + tx * b[i]) + ty * ((1 - tx) * c[i] + tx * d[i]) for i in (0, 1))


def sample(grid, y, x):
    """The nearest cell. Not bilinear: blending a wet cell with a dry one made a ring of light rain around every
    shower, and the forecast had 10-13% more cells over 0.2 mm/h than the radar then saw (log of 6-10.12.2026)."""
    ny, nx = len(grid), len(grid[0])
    if not (-0.5 <= y < ny - 0.5 and -0.5 <= x < nx - 0.5): return 0.0
    return grid[int(y + 0.5)][int(x + 0.5)]


def extrapolate(grid, field):
    """LEADS future grids: each cell traced back along the motion field, the newest frame read there."""
    ny, nx = len(grid), len(grid[0])
    out = [[[0.0] * nx for _ in range(ny)] for _ in range(LEADS)]
    if field is None: return out   # no rain to speak of: nothing will arrive either
    nodes, sp, _ = field
    for y in range(ny):
        for x in range(nx):
            py, px = float(y), float(x)
            for k in range(LEADS):
                vy, vx = interp_v(nodes, sp, py, px)
                py -= vy; px -= vx
                if py < -1 or px < -1 or py > ny or px > nx: break   # came from outside the radar's view
                out[k][y][x] = sample(grid, py, px)
    return out


# ---------- output ----------

def rle(grid, levels):
    out, last, n = [], None, 0
    for row in grid:
        for v in row:
            lv = 0
            while lv < len(levels) and v >= levels[lv]: lv += 1
            if lv == last: n += 1
            else:
                if last is not None: out += [last, n]
                last, n = lv, 1
    return out + [last, n]


def local_time(t):
    return t.strftime('%Y-%m-%dT%H:%M')


def archive_trial(out):
    """Optional private replay data. Stop at the configured UTC cutoff, even if scans are stale."""
    folder = f'{DATA}/raw/stability-trial'
    config = f'{folder}/until-utc'
    if not os.path.isfile(config): return
    with open(config) as fh:
        cutoff = dt.datetime.fromisoformat(fh.read().strip())
    if dt.datetime.now(dt.timezone.utc) >= cutoff: return
    stamp = out['time'].replace('-', '').replace(':', '')
    path = f'{folder}/{stamp}.json.gz'
    if os.path.exists(path): return
    record = {k: out[k] for k in ('issued', 'time', 'grid', 'levels', 'step', 'fc', 'stability') if k in out}
    record['past'] = out['past'][-1:]
    save(path, record, gz=True)


def run():
    meta = json.loads(get(LIST_URL))['data']
    bar = colour_bar(meta['radar_colorbar']['items'])
    levels, colors = [m for m, _ in bar], ['#%02x%02x%02x' % c for _, c in bar]
    frames_meta = {}
    for f in meta['types'].get('IMSRadar') or []:
        if not f['file_name'].endswith('_0.png'): continue   # a non-zero status: the radar was down for this frame
        frames_meta[dt.datetime.strptime(f['forecast_time'], '%Y-%m-%d %H:%M:%S')] = f['file_name']
    raw_dir = f'{DATA}/raw/radar'
    os.makedirs(raw_dir, exist_ok=True)
    frames = {}
    for t, fn in sorted(frames_meta.items()):
        path = f'{raw_dir}/{t:%Y%m%d%H%M}.json.gz'
        if os.path.exists(path):
            with gzip.open(path) as fh: frames[t] = [[v / 100 for v in row] for row in json.load(fh)]
            continue
        try: grid = decode(get(FILE_BASE + fn), bar)
        except Exception as e: print('frame failed', fn, e, file=sys.stderr); continue
        save(path, [[round(v * 100) for v in row] for row in grid], gz=True)
        frames[t] = grid
    cutoff = time.time() - KEEP_H * 3600
    for name in os.listdir(raw_dir):
        if os.path.getmtime(f'{raw_dir}/{name}') < cutoff: os.remove(f'{raw_dir}/{name}')
    out = {'issued': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), 'status': 'off',
           'source': 'Israel Meteorological Service radar; extrapolation by this site'}
    if not frames or meta.get('rain_radar_is_active') == '0':
        save(f'{DATA}/public/radar/now.json', out); print('no radar frames'); return
    last = max(frames)
    grid = frames[last]
    latest = pair_matches(frames, last)
    field = motion_field(frames, latest)
    if field and latest:
        pairs = [latest] + [pair_matches(frames, last - dt.timedelta(minutes=i * PAIR)) for i in range(1, 4)]
        stability = stability_grid(pairs, len(grid), len(grid[0]))
        if stability: out['stability'] = stability
    fc = extrapolate(grid, field)
    ny, nx = len(grid), len(grid[0])
    past = [t for t in sorted(frames) if t >= last - dt.timedelta(minutes=PAST * STEP)]
    mot = None
    if field:
        gy, gx = field[2]
        km_cell_y = (BOX['n'] - BOX['s']) * 111.2 / ny
        km_cell_x = (BOX['e'] - BOX['w']) * 111.2 * math.cos(math.radians(32)) / nx
        vy, vx = -gy * km_cell_y, gx * km_cell_x   # km per STEP, north and east
        mot = {'kmh': round(math.hypot(vy, vx) * 60 / STEP), 'dir': round(math.degrees(math.atan2(vx, vy)) % 360)}
    try:   # the verification must never cost the site its radar
        save_fc(last, fc, mot)
        verify(frames, last)
        extra = {'hind': hind(last, levels), 'skill': recent_skill(last)}
    except Exception as e:
        print('verify failed', repr(e), file=sys.stderr); extra = {}
    out.update({'status': 'ok', 'time': local_time(last), 'step': STEP,
                'grid': dict(BOX, nx=nx, ny=ny, proj='merc'), 'levels': levels, 'colors': colors,
                'past': [{'t': local_time(t), 'd': rle(frames[t], levels)} for t in past],
                'fc': [{'t': local_time(last + dt.timedelta(minutes=STEP * (k + 1))), 'd': rle(fc[k], levels)} for k in range(FC_LEADS)],
                'fc2': [{'t': local_time(last + dt.timedelta(minutes=L)), 'lead': L, 'd': rle(fc[L // STEP - 1], levels)}
                        for L in range(FC_LEADS * STEP + LONG_STEP, LEADS * STEP + 1, LONG_STEP)],
                'motion': mot, **{k: v for k, v in extra.items() if v}})
    try:
        from rain_archive import wind_at_issue
        out['winds'] = wind_at_issue(DATA, out['issued'])
    except Exception as e:
        print('wind unavailable', repr(e), file=sys.stderr)
    save(f'{DATA}/public/radar/now.json', out)
    try:
        from rain_archive import record
        record(DATA, out)
    except Exception as e:
        print('replay failed', repr(e), file=sys.stderr)
    try:
        archive_trial(out)
    except Exception as e:
        print('trial failed', repr(e), file=sys.stderr)
    try:
        from local_history import radar_hour
        radar_hour(DATA, last, fc, BOX)
    except Exception as e:
        print('station radar failed', repr(e), file=sys.stderr)
    print(f'radar {local_time(last)}: {len(frames)} frames, {len(past)} past, motion {mot}')


# ---------- verification ----------

def vbox_slice(ny, nx):
    """(row0, row1, col0, col1) of VBOX in the grid (rows linear in Web Mercator)."""
    m = lambda lat: math.log(math.tan(math.pi / 4 + lat * math.pi / 360))
    row = lambda lat: (m(BOX['n']) - m(lat)) / (m(BOX['n']) - m(BOX['s'])) * ny
    col = lambda lon: (lon - BOX['w']) / (BOX['e'] - BOX['w']) * nx
    return int(row(VBOX['n'])), int(math.ceil(row(VBOX['s']))), int(col(VBOX['w'])), int(math.ceil(col(VBOX['e'])))


def save_fc(t, fc, mot):
    d = f'{DATA}/raw/radar-fc'
    save(f'{d}/{t:%Y%m%d%H%M}.json.gz', {'motion': mot, 'leads': {
        str(L): [[round(v * 100) for v in row] for row in fc[L // STEP - 1]] for L in VLEADS}}, gz=True)
    cutoff = time.time() - FC_KEEP_H * 3600
    for name in os.listdir(d):
        if os.path.getmtime(f'{d}/{name}') < cutoff: os.remove(f'{d}/{name}')


def fractions(b, w):
    """Fraction of 1s in the w x w square around each cell (clipped at the edges), flat list, from a summed-area table."""
    ny, nx, h = len(b), len(b[0]), w // 2
    S = [[0] * (nx + 1) for _ in range(ny + 1)]
    for y in range(ny):
        acc, Sy, Sy1, by = 0, S[y], S[y + 1], b[y]
        for x in range(nx):
            acc += by[x]; Sy1[x + 1] = Sy[x + 1] + acc
    out = []
    for y in range(ny):
        y0, y1 = max(0, y - h), min(ny, y + h + 1)
        for x in range(nx):
            x0, x1 = max(0, x - h), min(nx, x + h + 1)
            out.append((S[y1][x1] - S[y0][x1] - S[y1][x0] + S[y0][x0]) / ((y1 - y0) * (x1 - x0)))
    return out


def scores(f, o, ofr):
    """f, o: 0/1 grids; ofr: {w: fractions of o}. -> {"h", "m", "f", "fss<w>": [sum (Pf-Po)^2, sum Pf^2 + Po^2]}.
    Sums, not ratios, so lines add up into a score over any period."""
    h = m = fa = 0
    for fr, orow in zip(f, o):
        for a, b in zip(fr, orow):
            if a and b: h += 1
            elif b: m += 1
            elif a: fa += 1
    out = {'h': h, 'm': m, 'f': fa}
    for w in VWINS:
        ff, oo = fractions(f, w), ofr[w]
        out[f'fss{w}'] = [round(sum((a - b) ** 2 for a, b in zip(ff, oo)), 2), round(sum(a * a + b * b for a, b in zip(ff, oo)), 2)]
    return out


def verify(frames, last):
    """Score the forecasts issued VLEADS minutes before the newest frame against it, once per frame; append a line
    to public/radar/verify/<month>.jsonl unless there was no rain over VBOX in any of them."""
    mark = f'{DATA}/raw/radar-fc/.verified'
    if os.path.exists(mark) and open(mark).read().strip() == local_time(last): return
    ny, nx = len(frames[last]), len(frames[last][0])
    r0, r1, c0, c1 = vbox_slice(ny, nx)
    crop = lambda g: [row[c0:c1] for row in g[r0:r1]]
    obs = crop(frames[last])
    wet = lambda g, thr: [[1 if v >= thr else 0 for v in row] for row in g]
    frac = lambda g: sum(map(sum, g)) / (len(g) * len(g[0]))
    line = {'t': local_time(last), 'wet': round(frac(wet(obs, VTHR[0])), 4), 'leads': {}}
    ofrs = {thr: (wet(obs, thr), {w: fractions(wet(obs, thr), w) for w in VWINS}) for thr in VTHR}
    any_rain = line['wet'] > 0
    for L in VLEADS:
        t0 = last - dt.timedelta(minutes=L)
        path = f'{DATA}/raw/radar-fc/{t0:%Y%m%d%H%M}.json.gz'
        old = f'{DATA}/raw/radar/{t0:%Y%m%d%H%M}.json.gz'   # IMS lists two hours: older frames come from raw/
        if not os.path.exists(path) or (t0 not in frames and not os.path.exists(old)): continue
        with gzip.open(path) as fh: j = json.load(fh)
        if str(L) not in j['leads']: continue   # made before this lead was kept
        fc = crop([[v / 100 for v in row] for row in j['leads'][str(L)]])
        if t0 in frames: pers = crop(frames[t0])
        else:
            with gzip.open(old) as fh: pers = crop([[v / 100 for v in row] for row in json.load(fh)])
        e = {'wet0': round(frac(wet(pers, VTHR[0])), 4), 'kmh': (j.get('motion') or {}).get('kmh')}
        for thr in VTHR:
            ob, ofr = ofrs[thr]
            e[str(thr)] = {'fc': scores(wet(fc, thr), ob, ofr), 'pers': scores(wet(pers, thr), ob, ofr)}
        any_rain = any_rain or e['wet0'] > 0
        line['leads'][str(L)] = e
    if line['leads'] and any_rain:
        d = f'{DATA}/public/radar/verify'
        os.makedirs(d, exist_ok=True)
        with open(f'{d}/{last:%Y-%m}.jsonl', 'a') as fh: fh.write(json.dumps(line, separators=(',', ':')) + '\n')
        print(f'verified {local_time(last)}: leads {",".join(line["leads"])}, wet {line["wet"]:.1%}')
    with open(mark, 'w') as fh: fh.write(local_time(last))


HIND = 30   # minutes: now.json carries the forecast made this long ago for the newest frame


def hind(last, levels):
    """{"lead", "d"}: the forecast made HIND minutes before the newest frame, for it (run-length coded like the
    frames), so the page can say what it expected for now at a place; None when that run's file is missing."""
    path = f'{DATA}/raw/radar-fc/{last - dt.timedelta(minutes=HIND):%Y%m%d%H%M}.json.gz'
    if not os.path.exists(path): return None
    with gzip.open(path) as fh: g = json.load(fh)['leads'][str(HIND)]
    return {'lead': HIND, 'd': rle([[v / 100 for v in row] for row in g], levels)}


def recent_skill(last, minutes=60):
    """How the extrapolation did over VBOX in the last hour, at 0.2 mm/h on the ~12 km scale: {"n", "wet",
    "30", "60", "120": FSS, "useful": 0.5 + wet / 2 (the usual bar for a forecast worth having)}, or None."""
    path = f'{DATA}/public/radar/verify/{last:%Y-%m}.jsonl'
    if not os.path.exists(path): return None
    with open(path, 'rb') as fh:
        fh.seek(0, 2); start = max(0, fh.tell() - 200_000); fh.seek(start)
        tail = fh.read().decode(errors='replace').splitlines()[1 if start else 0:]   # from mid-file: drop the partial line
    since = local_time(last - dt.timedelta(minutes=minutes))
    lines = [x for x in (json.loads(t) for t in tail if t.strip()) if x['t'] > since]
    if not lines: return None
    out = {'n': len(lines), 'wet': round(sum(x['wet'] for x in lines) / len(lines), 3)}
    out['useful'] = round(0.5 + out['wet'] / 2, 3)
    w = VWINS[0]
    for L in (30, 45, 60, 120):
        es = [x['leads'][str(L)][str(VTHR[0])]['fc'][f'fss{w}'] for x in lines if str(L) in x['leads']]
        b = sum(e[1] for e in es)
        out['n' + str(L)] = len(es)
        if es and b: out[str(L)] = round(1 - sum(e[0] for e in es) / b, 3)
    return out


def report(days=30):
    """Print the extrapolation against persistence, by lead, over the last `days` days of the log; split into
    scattered rain (under 5% of the area wet at issue time) and widespread rain."""
    d = f'{DATA}/public/radar/verify'
    since = local_time(dt.datetime.now() - dt.timedelta(days=days))
    lines = []
    for name in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        with open(f'{d}/{name}') as fh: lines += [json.loads(x) for x in fh if x.strip()]
    lines = [x for x in lines if x['t'] >= since]
    if not lines: print(f'no verification lines in the last {days} days'); return
    print(f'{len(lines)} frames with rain, {lines[0]["t"]} .. {lines[-1]["t"]}\n'
          'CSI: cell by cell (hits / (hits + misses + false alarms)). FSS: wet fraction in a square of ~12 / ~26 km.\n'
          'Each cell: extrapolation / persistence. A useful forecast has FSS above 0.5 + wet/2.')
    groups = [('all', lambda e: True), ('scattered (<5% wet)', lambda e: e['wet0'] < 0.05), ('widespread', lambda e: e['wet0'] >= 0.05)]
    for thr in VTHR:
        for gname, ok in groups:
            print(f'\n>= {thr} mm/h, {gname}')
            print(f'{"lead":>5} {"n":>5}  {"CSI":>11}' + ''.join(f'  {"FSS~" + str(round(w * 2.4)) + "km":>11}' for w in VWINS))
            for L in VLEADS:
                es = [x['leads'][str(L)] for x in lines if str(L) in x['leads'] and ok(x['leads'][str(L)])]
                if not es: continue
                def csi(k):
                    h, m, f = (sum(e[str(thr)][k][q] for e in es) for q in 'hmf')
                    return f'{h / (h + m + f):.2f}' if h + m + f else '  - '
                def fss(k, w):
                    a, b = (sum(e[str(thr)][k][f'fss{w}'][i] for e in es) for i in (0, 1))
                    return f'{1 - a / b:.2f}' if b else '  - '
                print(f'{L:>4}m {len(es):>5}  {csi("fc"):>5}/{csi("pers"):<5}' + ''.join(f'  {fss("fc", w):>5}/{fss("pers", w):<5}' for w in VWINS))


if __name__ == '__main__':
    if 'report' in sys.argv:
        a = sys.argv[sys.argv.index('report') + 1:]
        report(int(a[0]) if a and a[0].isdigit() else 30)
    else:
        with locked(): run()
