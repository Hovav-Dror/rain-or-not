"""Robustness check: same contested-day comparison, but with rain-gauge truth (Meteostat daily, UTC days)
instead of ERA5. Fetches model history at each station's coordinates in GMT (cached)."""
import csv, gzip, json, math, os, time, urllib.parse, urllib.request, sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__)); SD = os.path.join(HERE, 'stations'); CACHE = os.path.join(HERE, 'cache_st')
os.makedirs(CACHE, exist_ok=True)
STATIONS = {'40153': ('צפת (כנען)', 32.9667, 35.5), '40155': ('חיפה', 32.8, 35.0333), '40179': ('בית דגן', 32.0, 34.8167),
            '40180': ('נתב״ג', 32.0, 34.9), '40190': ('באר שבע', 31.25, 34.8),
            '40199': ('אילת', 29.55, 34.95)}
MODELS = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'meteofrance_seamless']
CODE = {'ecmwf_ifs025': 'ECMWF', 'gfs_seamless': 'GFS', 'icon_seamless': 'ICON', 'gem_seamless': 'GEM', 'meteofrance_seamless': 'ARPEGE'}
SEASONS = [('2024-02-04', '2024-04-30'), ('2024-10-01', '2025-04-30'), ('2025-10-01', '2026-04-30')]
LEADS = [0, 1, 3, 5]
THR = float(os.environ.get('THR', '0.5'))

def fetch(job):
    kind, sid, model, start, end = job
    _, lat, lon = STATIONS[sid]
    path = os.path.join(CACHE, f'{kind}_{sid}_{model}_{start}.json')
    if os.path.exists(path): return
    q = {'latitude': lat, 'longitude': lon, 'timezone': 'GMT', 'start_date': start, 'end_date': end, 'models': model}
    if kind == 'prev':
        q['hourly'] = ','.join(['precipitation'] + [f'precipitation_previous_day{L}' for L in LEADS if L])
        u = 'https://previous-runs-api.open-meteo.com/v1/forecast?' + urllib.parse.urlencode(q)
    else:
        q['hourly'] = 'precipitation'; u = 'https://archive-api.open-meteo.com/v1/archive?' + urllib.parse.urlencode(q)
    for a in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'research-script'}), timeout=120) as r:
                json.dump(json.load(r), open(path, 'w')); return
        except Exception as e:
            print('retry', sid, model, start, e, flush=True); time.sleep(30 if '429' in str(e) else 5 * (a + 1))
    print('FAILED', job, flush=True)

jobs = [('prev', s, m, a, b) for s in STATIONS for m in MODELS for a, b in SEASONS] + [('era5', s, 'era5_seamless', a, b) for s in STATIONS for a, b in SEASONS]
with ThreadPoolExecutor(3) as ex: list(ex.map(fetch, jobs))

def daily(js, var):
    h = js.get('hourly') or {}; arr = h.get(var)
    if arr is None: return {}
    acc = defaultdict(list)
    for t, v in zip(h['time'], arr): acc[t[:10]].append(v)
    return {d: sum(v) for d, v in acc.items() if len(v) == 24 and None not in v}

def load(kind, sid, model, var):
    out = {}
    for a, _ in SEASONS:
        p = os.path.join(CACHE, f'{kind}_{sid}_{model}_{a}.json')
        if os.path.exists(p): out.update(daily(json.load(open(p)), var))
    return out

def gauge(sid):
    out = {}
    for r in csv.reader(gzip.open(os.path.join(SD, sid + '.csv.gz'), 'rt')):
        if r[0] >= '2024-02-04' and int(r[0][5:7]) in (10, 11, 12, 1, 2, 3, 4) and r[4] != '': out[r[0]] = float(r[4])
    return out

def sign_p(b, c):
    n = b + c
    if not n: return 1.0
    return min(1.0, 2 * sum(math.comb(n, i) for i in range(max(b, c), n + 1)) / 2 ** n)

pool = {src: {L: defaultdict(lambda: [0, 0]) for L in LEADS} for src in ('gauge', 'era5')}
leads_first = {src: {L: defaultdict(int) for L in LEADS} for src in ('gauge', 'era5')}
bias = {src: {L: defaultdict(lambda: [0, 0]) for L in LEADS} for src in ('gauge', 'era5')}
agree = []
print(f'threshold {THR} mm, UTC days, winters Feb 2024 - Mar 2026\n')
print('station        lead truth  days cont   ' + '  '.join(f'{c:>6}' for c in CODE.values()) + '   best   b:c     p')
for sid, (name, _, _) in STATIONS.items():
    g = gauge(sid); e = load('era5', sid, 'era5_seamless', 'precipitation')
    both = [d for d in g if d in e]
    agree.append((name, len(both), sum((g[d] >= THR) == (e[d] >= THR) for d in both), sum(g[d] >= THR for d in both), sum(e[d] >= THR for d in both)))
    for L in LEADS:
        var = 'precipitation' if L == 0 else f'precipitation_previous_day{L}'
        F = {m: load('prev', sid, m, var) for m in MODELS}
        ms = [m for m in MODELS if len(F[m]) > 30]
        for src, T in (('gauge', g), ('era5', {d: e[d] for d in g if d in e})):
            days = [d for d in T if all(d in F[m] for m in ms)]
            cont = []
            for d in days:
                tw = T[d] >= THR; w = {m: F[m][d] >= THR for m in ms}
                for m in ms: bias[src][L][m][0] += w[m]; bias[src][L][m][1] += tw
                if 0 < sum(w.values()) < len(ms): cont.append((tw, w))
            acc = {m: sum(w[m] == tw for tw, w in cont) for m in ms}
            for m in ms: pool[src][L][m][0] += acc[m]; pool[src][L][m][1] += len(cont)
            rk = sorted(ms, key=lambda m: -acc[m]); a, r = rk[0], rk[1]
            leads_first[src][L][a] += 1
            b = sum(w[a] == tw and w[r] != tw for tw, w in cont); c = sum(w[r] == tw and w[a] != tw for tw, w in cont)
            if src == 'gauge' or True:
                print(f'{name:<14} L{L}  {src:<5} {len(days):4d} {len(cont):4d}   ' + '  '.join(f'{acc[m]/len(cont)*100:5.0f}%' if m in acc and cont else '     -' for m in MODELS) + f'  {CODE[a]:>6} {b:3d}:{c:<3d} {sign_p(b, c):.3f}')
print('\nHow often ERA5 and the gauge agree on wet/dry (same UTC day):')
for name, n, ok, gw, ew in agree: n and print(f'  {name:<14} {ok/n*100:.0f}% of {n} days; wet days: gauge {gw}, ERA5 {ew}')
for src in ('gauge', 'era5'):
    print(f'\nPooled over stations, truth = {src}:')
    for L in LEADS:
        s = sorted(pool[src][L].items(), key=lambda kv: -kv[1][0] / max(1, kv[1][1]))
        print(f'  L{L}: ' + '  '.join(f'{CODE[m]} {a/n*100:.0f}%' for m, (a, n) in s) + f'  | leads at: ' + ', '.join(f'{CODE[m]} {k}' for m, k in sorted(leads_first[src][L].items(), key=lambda kv: -kv[1])))
    print('  bias (forecast wet / observed wet): ' + ' | '.join(f'L{L}: ' + ' '.join(f'{CODE[m]} {fw/max(1,ow):.2f}' for m, (fw, ow) in bias[src][L].items()) for L in (0, 3)))
