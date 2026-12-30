#!/usr/bin/env python3
"""Collect Israel Meteorological Service (IMS) data for the weather site. Runs from cron on the server.

  ims-collect.py obs   every 20 minutes: rain gauges from the open 10-minute feed (last hour only),
                       kept as hourly totals per station, so an archive builds up from the first run.
  ims-collect.py fc    every 3 hours: IMS hourly forecast per town (the feed behind ims.gov.il city pages),
                       published for the site and archived per run, so IMS can later be scored like the models.
  ims-collect.py backfill [FROM [TO]]   once, by hand: past 10-minute gauge data from the IMS API (needs a token in
                       $IMS_TOKEN or ~/.ims-token), merged into the same hourly files. Fills only hours the live feed
                       left empty, so it is safe to rerun. FROM/TO are YYYY-MM-DD (default 2025-09-01 to today).
                       For long ranges, run it on another machine and bring the result over with import.
                       The API's clock is always winter time, whatever its suffix says. Runs before Dec 2026 trusted
                       the suffix and put summer-time hours one hour early; --replace refetches the range and
                       overwrites the hours near summer time (backfill --replace 2025-09-01 2025-10-31, and
                       2026-03-01 2026-10-31).
  ims-collect.py leads  (also at the end of every fc run): from the archived forecast runs, the IMS forecast for each
                       day as it stood 1..7 days before, per town, so the site can score IMS like the models.
  ims-collect.py import DIR [--replace]   merge station files made elsewhere (DIR/public/obs/*.json, from a backfill
                       run with IMS_DATA=DIR) into DATA, filling only empty hours (--replace: also overwriting the hours
                       near summer time). Takes seconds, so the server never has to spend hours on the API.

Writes into DATA (default /srv/static/weather-data):
  public/stations.json        gauge stations with coordinates and the first hour collected; norain: listed in
                              NO_RAIN, so not used as actual rain
  public/obs/<station>.json   {"start": "YYYY-MM-DDTHH" UTC, "rain": [...], "temp": [...], "feel": [...]}
                              index i = the UTC hour start+i: rain total in that hour (only if all six 10-minute values
                              arrived); temp and feel (apparent temperature) at the end of that hour
  public/fc/index.json        forecast places [{lid, name, lat, lon}] and the time of the last run
  public/fc/<lid>.json        {"issued", "time": [local "YYYY-MM-DDTHH:00"], "rain": [], "temp": [], "chance": [],
                               "earlier": {local hour: {at: UTC milliseconds, rain, temp, chance}}}
  public/fc/leads/<lid>.json  {"from": first day, "leads": {"1": {"YYYY-MM-DD": [24 hourly rain values], ...}, ... "7": {...}}}
                              lead L of day D = the last run issued before D 00:00 local minus L-1 days (lead 1: the
                              last run of the day before), like the models' "N days before". Value h = the hour h..h+1,
                              the same as public/fc/<lid>.json. Only days the run covers in full.
  public/grid/gauges.json     the last 48 hours of rain at every gauge, for the map tab (written with obs):
                              {"time0": local "YYYY-MM-DDTHH:00", "st": [[id, lat, lon, [rain, ...]], ...]}
                              index i = the hour ENDING at time0+i (local), as in the model grid files
  raw/obs-recent.json         10-minute values of the last two days, so a later run can complete an hour
  archive/fc-YYYY-MM-DDTHH.json.gz  every forecast run (rain and temperature per place)
public/ is served at https://numbersguys.com/weather/ims/ (deploy.sh links it into each release).
Data: Israel Meteorological Service. Python 3 standard library only.
"""
from zoneinfo import ZoneInfo
import contextlib, datetime as dt, fcntl, glob, gzip, json, math, os, sys, time, urllib.request, xml.etree.ElementTree as ET

DATA = os.environ.get('IMS_DATA', '/srv/static/weather-data')
HERE = os.path.dirname(os.path.abspath(__file__))
UA = {'User-Agent': 'Mozilla/5.0 (compatible; weather-compare/1.0)'}
OBS_URL = 'https://ims.gov.il/sites/default/files/ims_data/xml_files/imslasthour.xml'
PLACES_URL = 'https://ims.gov.il/he/city_portal/1'
FC_URL = 'https://ims.gov.il/he/forecast_data/{}'
WARN_URL = 'https://ims.gov.il/he/warnings'
API = 'https://api.ims.gov.il/v1/envista/stations'
IST = dt.timezone(dt.timedelta(hours=2))  # IMS 10-minute data (feed and API) is always in Israel standard (winter) time
JERUSALEM = ZoneInfo('Asia/Jerusalem')
# Gauges whose rain channel can't be trusted (checked by hand against their neighbours). The site skips them
# as "actual" rain and the map leaves them out; their files are still collected.
NO_RAIN = {
    115: 'LEV KINERET: no rain values from Dec 2025 to Oct 2026, and about half of what Kefar Nahum and Bet Zayda '
         '(7-8 km) measure in the hours it does report (Sep 2025 - Dec 2026)',
}


def near_dst(hk, margin=3):
    """True if the UTC hour hk is within margin hours of Israel summer time: the hours a backfill made before
    Dec 2026 put one hour too early, since it trusted the API's +03:00 suffix."""
    t = dt.datetime.strptime(hk, '%Y-%m-%dT%H').replace(tzinfo=dt.timezone.utc)
    return any((t + dt.timedelta(hours=h)).astimezone(JERUSALEM).utcoffset() == dt.timedelta(hours=3)
               for h in range(-margin, margin + 1))


@contextlib.contextmanager
def locked():
    """obs (cron) and backfill both rewrite public/obs/*.json; this keeps them from overwriting each other."""
    os.makedirs(DATA, exist_ok=True)
    with open(f'{DATA}/.obs.lock', 'w') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def get(url, tries=4, headers=UA):
    for a in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                return r.read()
        except Exception as e:
            if a == tries - 1: raise
            print('retry', url, e, file=sys.stderr); time.sleep(10 * (a + 1))


def load(path, default):
    try:
        with open(path, encoding='utf-8') as f: return json.load(f)
    except FileNotFoundError:
        return default


def save(path, obj, gz=False):
    """Write atomically, so nginx never serves half a file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    data = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
    with (gzip.open if gz else open)(tmp, 'wb') as f: f.write(data)
    os.replace(tmp, path)


def hour_key(t):  # UTC datetime -> "YYYY-MM-DDTHH"
    return t.strftime('%Y-%m-%dT%H')


def num(v):
    v = (v or '').strip()
    return float(v) if v else None


def apparent(t, rh, ws):
    """Apparent temperature (Steadman, as Open-Meteo's apparent_temperature): air temp, humidity %, wind m/s."""
    if None in (t, rh, ws): return None
    e = rh / 100 * 6.105 * math.exp(17.27 * t / (237.7 + t))
    return round(t + 0.33 * e - 0.70 * ws - 4.0, 1)


def obs():
    try:
        collect_ims()
    finally:
        # Keep agriculture independent of a failed IMS request.
        try:
            import agro
            now = dt.datetime.now(JERUSALEM)
            if now.hour in (6, 10, 14, 18, 22) and now.minute < 20:
                agro.sync(DATA)
        except Exception as e:
            print('agro failed:', e, file=sys.stderr)


def collect_ims():
    root = ET.fromstring(get(OBS_URL))
    with locked(): _obs(root)
    try: warn()
    except Exception as e: print('warn failed:', e, file=sys.stderr)
    try:
        from local_history import update_ims
        update_ims(DATA, load_stations().values())
    except Exception as e: print('history failed:', e, file=sys.stderr)


def merge(path, hours, fill_only=False, replace=()):
    """Write {hour key: {'rain', 'temp', 'feel'}} into a station file, growing it backwards or forwards as needed.
    fill_only keeps values already there (the live feed's), so a backfill never changes what the site showed;
    hours in replace are overwritten anyway, with None too (to correct wrong hours)."""
    cur = load(path, None)
    keys = sorted(hours)
    if not keys: return cur
    hk0 = lambda k: dt.datetime.strptime(k, '%Y-%m-%dT%H')
    if cur is None: cur = {'start': keys[0], 'rain': []}
    shift = int((hk0(cur['start']) - hk0(keys[0])).total_seconds() // 3600)
    if shift > 0:  # earlier than the file starts: move the start back and pad every series
        for k in ('rain', 'temp', 'feel'):
            if k in cur: cur[k] = [None] * shift + cur[k]
        cur['start'] = keys[0]
    t0 = hk0(cur['start'])
    for hk in keys:
        i = int((hk0(hk) - t0).total_seconds() // 3600)
        for k, v in hours[hk].items():
            arr = cur.setdefault(k, [])
            arr.extend([None] * (i + 1 - len(arr)))
            if fill_only and arr[i] is not None and hk not in replace: continue
            arr[i] = v
    n = max(len(cur[k]) for k in ('rain', 'temp', 'feel') if k in cur)
    for k in ('rain', 'temp', 'feel'):
        if k in cur: cur[k].extend([None] * (n - len(cur[k])))
    lead = next((i for i in range(n) if any(cur[k][i] is not None for k in ('rain', 'temp', 'feel') if k in cur)), 0)
    if lead:  # replaced hours can leave the file starting with empty hours
        for k in ('rain', 'temp', 'feel'):
            if k in cur: cur[k] = cur[k][lead:]
        cur['start'] = hour_key(t0 + dt.timedelta(hours=lead))
    save(path, cur)
    return cur


def hour_values(slots, partial=False):
    """Six 10-minute slots {'0'..'5': {'r', 't', 'f'}} -> one hour: rain total only if all six arrived,
    temperature and apparent temperature at the end of the hour. A negative value is an IMS error code, so that
    hour gets no rain total.
    partial (the live feed, while the hour is still arriving or when slots went missing): rain that already fell
    proves the hour wet, so it gets the total so far (a lower bound); a dry hour needs at least five slots.
    The live run rewrites each hour as more slots arrive, so the full total replaces it."""
    vals = [v['r'] for v in slots.values()]
    valid = all(r is not None and r >= 0 for r in vals)  # IMS error codes are negative (-9999)
    tot = round(sum(vals), 2) if valid and vals else None
    if len(slots) == 6 or tot is None: rain = tot if len(slots) == 6 else None
    elif partial and (tot >= 0.1 or len(slots) >= 5): rain = tot
    else: rain = None
    return {'rain': rain, 'temp': slots.get('5', {}).get('t'), 'feel': slots.get('5', {}).get('f')}


def now_values(hours):
    """The station's latest 10-minute reading and the rain of the last hour, from {hour key: slots}:
    {'at': local time of the reading's end, 't', 'f', 'r60'} (r60 counts only slots that arrived)."""
    flat = sorted((dt.datetime.strptime(hk, '%Y-%m-%dT%H').replace(tzinfo=dt.timezone.utc) + dt.timedelta(minutes=10 * int(k)), v)
                  for hk, sl in hours.items() for k, v in sl.items() if isinstance(v, dict))
    if not flat: return None
    last_t, last = flat[-1]
    rec = [v['r'] for t, v in flat if t > last_t - dt.timedelta(minutes=60) and v.get('r') is not None and v['r'] >= 0]
    end = (last_t + dt.timedelta(minutes=10)).astimezone(JERUSALEM)
    return {**{k: last.get(k) for k in ('rh','wind','gust','dew','t','f')},
            'at': end.strftime('%Y-%m-%dT%H:%M'), 'r60': round(sum(rec), 2) if len(rec) == 6 else None}


def _obs(root):
    touched = {}  # station -> set of hour keys
    irregular = set()
    raw = load(f'{DATA}/raw/obs-recent.json', {})
    from local_history import valid, dew
    for o in root.iter('Observation'):
        rain = (o.findtext('Rain') or '').strip()
        if rain == '': continue
        stn = o.findtext('stn_num').strip()
        end = dt.datetime.fromisoformat(o.findtext('time_obs').strip()).replace(tzinfo=IST).astimezone(dt.timezone.utc)
        if end.minute % 10:  # a station reporting off the 10-minute grid: its values can't be tiled into hours safely
            irregular.add(int(stn)); continue
        start = end - dt.timedelta(minutes=10)            # a 10-minute value belongs to the hour it started in
        hk, slot = hour_key(start), start.minute // 10    # slot 0..5
        t = valid(num(o.findtext('TD')), -60, 65)
        rh = valid(num(o.findtext('RH')), 0, 100)
        ws = valid(num(o.findtext('WS')), 0, 100)
        gust = valid(num(o.findtext('WSmax')), 0, 110)
        raw.setdefault(stn, {}).setdefault(hk, {})[str(slot)] = {
            'r': float(rain), 't': t, 'f': apparent(t, rh, ws), 'rh': rh, 'dew': dew(t, rh),
            'low': valid(num(o.findtext('TDmin')), -60, 65),
            'high': valid(num(o.findtext('TDmax')), -60, 65),
            'wind': round(ws*3.6, 1) if ws is not None else None,
            'wd': valid(num(o.findtext('WD')), 0, 360),
            'wd_std': valid(num(o.findtext('STDwd')), 0, 180),
            'gust': round(gust*3.6, 1) if gust is not None else None}
        touched.setdefault(stn, set()).add(hk)
    old = hour_key(dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=48))
    for hrs in raw.values():
        for hk in [k for k in hrs if k < old]: del hrs[hk]
    save(f'{DATA}/raw/obs-recent.json', raw)

    stations = load_stations()
    for i in irregular:
        if i in stations: stations[i]['irregular'] = True  # the site skips these as "actual" rain
    for stn, hours in touched.items():
        cur = merge(f'{DATA}/public/obs/{stn}.json', {hk: hour_values(
            {k: (v if isinstance(v, dict) else {'r': v}) for k, v in raw[stn][hk].items()}, partial=True) for hk in hours})
        nv = now_values(raw[stn])
        if cur is not None and nv: cur['now'] = nv; save(f'{DATA}/public/obs/{stn}.json', cur)
        s = stations.get(int(stn))
        if s is not None and 'from' not in s: s['from'] = cur['start']
    save(f'{DATA}/public/stations.json', sorted(stations.values(), key=lambda s: s['id']))
    print(f'obs: {len(touched)} stations updated')
    gauges(stations.values())


def load_stations():
    """{id: station} from the public list (or the seed list), with the NO_RAIN flags applied."""
    st = {s['id']: s for s in load(f'{DATA}/public/stations.json', None) or load(f'{HERE}/ims-stations.json', [])}
    for s in st.values():
        if s['id'] in NO_RAIN: s['norain'] = True
        else: s.pop('norain', None)
    return st


def recent_obs(cur, limit=72):
    skip = max(0, len(cur['rain']) - limit)
    t = dt.datetime.fromisoformat(cur['start']) + dt.timedelta(hours=skip)
    return dict(start=hour_key(t), now=cur.get('now'),
                **{k:cur[k][skip:] for k in ('rain','temp','feel') if k in cur})


def gauges(stations, hours=48):
    """All gauges' recent rain in one small file, so the map needs one request instead of one per station.
    Station files index the UTC hour a total STARTED in; the map indexes by the local hour it ENDED in."""
    now = dt.datetime.now(dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
    first = now - dt.timedelta(hours=hours)           # start of the first hour
    out = []
    for s in stations:
        if s.get('irregular') or s.get('norain') or s.get('lat') is None: continue
        cur = load(f'{DATA}/public/obs/{s["id"]}.json', None)
        if not cur: continue
        t0 = dt.datetime.strptime(cur['start'], '%Y-%m-%dT%H').replace(tzinfo=dt.timezone.utc)
        save(f'{DATA}/public/recent/{s["id"]}.json', recent_obs(cur))
        off = int((first - t0).total_seconds() // 3600)
        rain = cur.get('rain') or []
        vals = [rain[off + i] if 0 <= off + i < len(rain) else None for i in range(hours)]
        while vals and vals[-1] is None: vals.pop()
        if any(v is not None for v in vals):
            out.append([s['id'], s['lat'], s['lon'], [None if v is None or v < 0 else round(v, 1) for v in vals]])
    end1 = (first + dt.timedelta(hours=1)).astimezone(JERUSALEM)
    save(f'{DATA}/public/grid/gauges.json', {'time0': end1.strftime('%Y-%m-%dT%H:00'), 'st': out})


def series_hours(cur):
    """A station file -> {hour key: {'rain', 'temp', 'feel'}} for the hours that have any value."""
    t0 = dt.datetime.strptime(cur['start'], '%Y-%m-%dT%H')
    out = {}
    for k in ('rain', 'temp', 'feel'):
        for i, v in enumerate(cur.get(k) or []):
            if v is not None: out.setdefault(hour_key(t0 + dt.timedelta(hours=i)), {})[k] = v
    return out


EMPTY = {'rain': None, 'temp': None, 'feel': None}


def import_dir(src, replace=False):
    """replace: also overwrite the hours near summer time that DIR covers (see near_dst), to carry a corrected
    backfill over; other hours are still filled only where empty."""
    files = sorted(f for f in os.listdir(f'{src}/public/obs') if f.endswith('.json'))
    with locked():
        stations = load_stations()
        for f in files:
            sid = int(f[:-5])
            new = load(f'{src}/public/obs/{f}', {'start': '2000-01-01T00'})
            hours, fix = series_hours(new), set()
            if replace:
                t0 = dt.datetime.strptime(new['start'], '%Y-%m-%dT%H')
                fix = {hk for i in range(-3, len(new.get('rain') or [])) if near_dst(hk := hour_key(t0 + dt.timedelta(hours=i)))}
                hours = {hk: {**EMPTY, **hours.get(hk, {})} if hk in fix else v for hk, v in {**dict.fromkeys(fix), **hours}.items()}
            cur = merge(f'{DATA}/public/obs/{f}', hours, fill_only=True, replace=fix)
            if cur and sid in stations: stations[sid]['from'] = cur['start']
        save(f'{DATA}/public/stations.json', sorted(stations.values(), key=lambda s: s['id']))
    print(f'import: {len(files)} stations')


def token():
    t = os.environ.get('IMS_TOKEN')
    if not t:
        try:
            with open(os.path.expanduser('~/.ims-token')) as f: t = f.read().strip()
        except FileNotFoundError:
            sys.exit('backfill needs an IMS API token in $IMS_TOKEN or ~/.ims-token')
    return t


def api_get(url, hdr, tries=12):
    """The IMS API answers most requests (about 70% in Dec 2026, at random) with an HTML error page instead of JSON;
    retrying soon works, so many quick tries beat a few slow ones. An empty body means no data for that range."""
    for a in range(tries):
        body = get(url, headers=hdr)
        if not body.strip(): return []
        try: return json.loads(body)['data']
        except ValueError:
            if a == tries - 1: raise ValueError('no JSON after %d tries' % tries)
            time.sleep(2)


def backfill(start='2025-09-01', end=None, replace=False):
    """Past gauge data from the IMS API (api.ims.gov.il, Envista), in month chunks per station.
    replace: refetch every month and overwrite the hours near summer time in the range (see near_dst); a station
    with a failed month is left untouched, so rerun it."""
    hdr = {**UA, 'Authorization': 'ApiToken ' + token()}
    start = dt.date.fromisoformat(start)
    end = dt.date.fromisoformat(end) if end else dt.date.today()
    api = {s['stationId']: s for s in json.loads(get(API, headers=hdr))}
    with locked():
        stations = load_stations()
    if os.environ.get('IMS_LIMIT'): stations = dict(list(stations.items())[:int(os.environ['IMS_LIMIT'])])
    if os.environ.get('IMS_STATIONS'):  # e.g. IMS_STATIONS=123,224 to rerun stations that failed
        stations = {k: v for k, v in stations.items() if str(k) in os.environ['IMS_STATIONS'].split(',')}
    done = failed = 0
    for sid in sorted(stations):
        a = api.get(sid)
        if not a or a.get('timebase') != 10:
            print('skip', sid, 'not a 10-minute station in the API', file=sys.stderr); continue
        slots = {}  # hour key -> {slot: {'r', 't', 'f'}}
        bad = False
        per_month = {}
        for k, v in series_hours(load(f'{DATA}/public/obs/{sid}.json', None) or {'start': '2000-01-01T00'}).items():
            if v.get('rain') is not None: per_month[k[:7]] = per_month.get(k[:7], 0) + 1
        have = {m for m, n in per_month.items() if n >= 0.9 * 24 * 28}  # nearly full months: a rerun skips them
        d = start
        while d <= end:
            nxt = min((d.replace(day=1) + dt.timedelta(days=32)).replace(day=1), end + dt.timedelta(days=1))
            if not replace and f'{d:%Y-%m}' in have and nxt <= dt.date.today() - dt.timedelta(days=1):  # the current month is always fetched
                d = nxt; continue
            url = f'{API}/{sid}/data?from={d:%Y/%m/%d}&to={nxt:%Y/%m/%d}'
            try:
                rows = api_get(url, hdr)
            except Exception as e:
                print('skip', sid, d, e, file=sys.stderr); failed += 1; rows = []; bad = True
            for row in rows:
                ch = {c['name']: c['value'] for c in row['channels'] if c.get('valid') and c.get('status') == 1}
                if ch.get('Rain') is None: continue
                # The clock is always winter time (IMS API guide), even when the suffix says +03:00: ignore the suffix.
                t_end = dt.datetime.fromisoformat(row['datetime'][:19]).replace(tzinfo=IST).astimezone(dt.timezone.utc)
                if t_end.minute % 10: continue
                st = t_end - dt.timedelta(minutes=10)  # same convention as the live feed: the hour the value started in
                t = ch.get('TD')
                slots.setdefault(hour_key(st), {})[str(st.minute // 10)] = {
                    'r': float(ch['Rain']), 't': t, 'f': apparent(t, ch.get('RH'), ch.get('WS'))}
            d = nxt
            time.sleep(0.5)
        hours = {hk: hour_values(v) for hk, v in slots.items()}
        fix = set()
        if replace:
            if bad:
                print('replace: left', sid, 'unchanged after a failed month', file=sys.stderr); continue
            t = dt.datetime.combine(start, dt.time(), IST).astimezone(dt.timezone.utc) - dt.timedelta(hours=3)
            stop = dt.datetime.combine(end + dt.timedelta(days=1), dt.time(), IST).astimezone(dt.timezone.utc) + dt.timedelta(hours=3)
            while t < stop:
                if near_dst(hour_key(t)): fix.add(hour_key(t))
                t += dt.timedelta(hours=1)
            hours = {**{hk: EMPTY for hk in fix}, **hours}
        with locked():
            cur = merge(f'{DATA}/public/obs/{sid}.json', hours, fill_only=True, replace=fix)
            all_st = load_stations()
            if cur and sid in all_st:
                all_st[sid]['from'] = cur['start']
                save(f'{DATA}/public/stations.json', sorted(all_st.values(), key=lambda s: s['id']))
        done += 1
        wet = sum(1 for h in hours.values() if h['rain'])
        print(f"backfill {sid} {stations[sid].get('en', '')}: {len(hours)} hours, {wet} with rain", flush=True)
    print(f'backfill: {done} stations' + (f', {failed} months failed (rerun to fill them)' if failed else ''))


def warn():
    """IMS warnings in force now or later, for the public (not aviation-only types), plus each IMS town's
    warning region, so the site can show the warnings for the region of the nearest town."""
    cp = json.loads(get(PLACES_URL))['data']
    public = {k for k, v in cp['warnings_metadata']['ims_warning_type'].items() if v.get('for_app') == '1'}
    names = {k: v['name'] for k, v in cp['warnings_metadata']['ims_warning_type'].items()}
    full = json.loads(get(WARN_URL))['data']['full_warnings_data']
    now = dt.datetime.now(ZoneInfo('Asia/Jerusalem')).strftime('%Y-%m-%d %H:%M:%S')  # the feed's times are local
    seen = {}
    for regs in full.values():
        for ws in regs.values():
            for w in ws.values():
                if w['warning_type_id'] not in public or w['wid'] in seen: continue
                if w['valid_to'] < now: continue
                text = ' '.join((w.get('full_he') or w.get('text') or '').split())
                color = 'red' if 'אדומ' in text else 'orange' if 'כתומ' in text else 'yellow'
                seen[w['wid']] = {'id': int(w['wid']), 'color': color, 'type': names.get(w['warning_type_id'], ''),
                                  'he': text, 'from': w['valid_from'][:16], 'to': w['valid_to'][:16],
                                  'regions': [int(r) for r in w.get('regions') or []]}
    rid = {p['lid']: int(p['rid']) for p in cp['locations'].values() if p.get('rid')}
    order = {'red': 0, 'orange': 1, 'yellow': 2}
    ws = sorted(seen.values(), key=lambda w: (order[w['color']], w['from']))
    save(f'{DATA}/public/warn.json', {'updated': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
                                      'warnings': ws, 'rid': rid})
    print(f'warn: {len(ws)} warnings')


def remember_hours(hours, forecast, captured):
    """Keep only the next three whole hours after the town's data became available."""
    stamp = int(captured * 1000)
    start = dt.datetime.fromtimestamp(captured, dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
    for n in range(1, 4):
        local = (start + dt.timedelta(hours=n)).astimezone(JERUSALEM)
        if local.replace(fold=0).utcoffset() != local.replace(fold=1).utcoffset():
            continue  # the feed cannot distinguish the two occurrences of the same clock hour
        key = local.strftime('%Y-%m-%dT%H:00')
        if key not in forecast['time'] or hours.get(key, {}).get('at', 0) >= stamp:
            continue
        i = forecast['time'].index(key)
        values = {k: forecast[k][i] for k in ('rain', 'temp', 'chance') if i < len(forecast.get(k, []))}
        if any(v is not None for v in values.values()):
            hours[key] = dict(at=stamp, **values)


def recent_forecasts():
    """Include the start of today even on the first visit from this browser."""
    out = {}
    today = dt.datetime.now(JERUSALEM).date().isoformat()
    for path in sorted(glob.glob(f'{DATA}/archive/fc-*.json.gz'))[-12:]:
        try:
            with gzip.open(path) as fh:
                run = json.load(fh)
            # Older runs only recorded the batch start. Use the completed file as an upper bound.
            completed = os.path.getmtime(path)
            for lid, forecast in run['places'].items():
                remember_hours(out.setdefault(lid, {}), forecast, forecast.get('captured', completed))
        except (OSError, EOFError, ValueError, TypeError, KeyError) as e:
            print('skip earlier forecast', path, e, file=sys.stderr)
    return {lid: {k: v for k, v in hours.items() if k[:10] >= today} for lid, hours in out.items()}


def fc():
    places = json.loads(get(PLACES_URL))['data']['locations'].values()
    places = [p for p in places if p.get('is_park') != '1']  # towns only; nature reserves are skipped
    if os.environ.get('IMS_LIMIT'): places = places[:int(os.environ['IMS_LIMIT'])]  # for testing
    issued = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    index, archive = [], {}
    earlier = recent_forecasts()
    for p in places:
        try:
            data = json.loads(get(FC_URL.format(p['lid'])))['data']
        except Exception as e:
            print('skip', p['lid'], e, file=sys.stderr); continue
        rows = sorted((h for d in data.values() for h in (d.get('hourly') or {}).values()), key=lambda h: h['forecast_time'])
        num = lambda v: None if v in (None, '') else float(v)
        out = {'issued': issued, 'name': p['name'],
               'time': [h['forecast_time'][:13].replace(' ', 'T') + ':00' for h in rows],
               'rain': [num(h.get('rain')) for h in rows],
               'temp': [num(h.get('precise_temperature') or h.get('temperature')) for h in rows],
               'chance': [num(h.get('rain_chance')) for h in rows]}
        if not rows: continue
        captured = time.time()
        out['earlier'] = earlier.get(str(p['lid']), {})
        remember_hours(out['earlier'], out, captured)
        save(f"{DATA}/public/fc/{p['lid']}.json", out)
        index.append({'lid': int(p['lid']), 'name': p['name'], 'lat': float(p['lat']), 'lon': float(p['lon'])})
        archive[p['lid']] = {k: out[k] for k in ('time', 'rain', 'temp', 'chance')}
        archive[p['lid']]['captured'] = captured
        time.sleep(1.5)  # be gentle with ims.gov.il
    save(f'{DATA}/public/fc/index.json', {'issued': issued, 'places': index})
    save(f"{DATA}/archive/fc-{issued[:13]}.json.gz", {'issued': issued, 'places': archive}, gz=True)
    print(f'fc: {len(index)} places')
    try:
        leads()
    except Exception as e:  # scoring is extra: never let it fail the forecast run
        print('leads failed:', e, file=sys.stderr)


MAX_LEAD = 7


def leads():
    """Rebuild public/fc/leads/ from every archived run (a few hundred small files, a second or two)."""
    adir = f'{DATA}/archive'
    runs = sorted(f for f in os.listdir(adir) if f.startswith('fc-') and f.endswith('.json.gz')) if os.path.isdir(adir) else []
    out = {}   # lid -> lead -> day -> 24 values; runs are read oldest first, so a later run overwrites an earlier one
    for f in runs:
        try:
            with gzip.open(f'{adir}/{f}', 'rb') as fh: j = json.loads(fh.read())
        except Exception as e:
            print('skip', f, e, file=sys.stderr); continue
        issued = dt.datetime.strptime(j['issued'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)
        for lid, p in j['places'].items():
            at = dict(zip(p['time'], p['rain']))
            for day in sorted({t[:10] for t in p['time']}):
                start = dt.datetime.strptime(day, '%Y-%m-%d').replace(tzinfo=JERUSALEM)
                vals = [at.get(f'{day}T{h:02d}:00') for h in range(24)]
                if any(v is None for v in vals): continue
                for L in range(1, MAX_LEAD + 1):
                    if issued < start - dt.timedelta(days=L - 1):
                        out.setdefault(lid, {}).setdefault(str(L), {})[day] = vals
    for lid, ls in out.items():
        days = [d for l in ls.values() for d in l]
        save(f'{DATA}/public/fc/leads/{lid}.json', {'from': min(days), 'leads': ls})
    print(f'leads: {len(out)} places from {len(runs)} runs')


def history():
    from local_history import update_ims
    import agro
    update_ims(DATA, load_stations().values(), rebuild=True)
    agro.sync(DATA, full=True)


if __name__ == '__main__':
    args = [a for a in sys.argv[2:] if a != '--replace']
    kw = {'replace': True} if '--replace' in sys.argv[2:] else {}
    {'obs': obs, 'history': history, 'fc': fc, 'leads': leads, 'backfill': backfill, 'import': import_dir}[sys.argv[1]](*args, **kw)
