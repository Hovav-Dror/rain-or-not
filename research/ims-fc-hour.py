#!/usr/bin/env python3
"""Which hour does the IMS town forecast's rain at local time T cover: T-1..T (like Open-Meteo) or T..T+1?

Compares the archived IMS forecast runs (server: weather-data/archive/fc-*.json.gz) with the IMS gauges
(weather-data/public/obs) within 5 km of each IMS town, at lags -2..+2 hours. The same test runs on
Open-Meteo models over the same gauges and hours as a calibration: their convention is known (T-1..T),
so the result counts only if most models peak there too. With few rain events, timing errors swamp a
one-hour shift and the calibration fails (2 Dec 2026, one day of rain: it failed).

  python3 research/ims-fc-hour.py            copies the data from the server over ssh (read only)
Needs ssh access to personal-server (as tools/deploy.sh). Python 3 standard library only.
"""
import datetime as dt, glob, gzip, json, math, os, subprocess, sys, tempfile, urllib.parse, urllib.request

HOST = os.environ.get('W_HOST', 'personal-server')
DATA = '/srv/static/weather-data'
SITE = 'https://numbersguys.com/weather/ims/'
UA = {'User-Agent': 'Mozilla/5.0 (compatible; weather-compare/1.0)'}
IST = dt.timedelta(hours=2)  # Israel winter time; the archive starts in December
MODELS = ['ecmwf_ifs', 'icon_global', 'gfs_seamless', 'meteofrance_seamless', 'best_match']
LAGS = range(-2, 3)  # L: forecast value at T vs gauge hour [T-1+L, T+L)


def get(url):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120))


def km(a, b):
    r = math.pi / 180
    x = math.sin((b['lat'] - a['lat']) * r / 2) ** 2 + math.cos(a['lat'] * r) * math.cos(b['lat'] * r) * math.sin((b['lon'] - a['lon']) * r / 2) ** 2
    return 12742 * math.asin(math.sqrt(x))


def corr(a, b):
    n = len(a)
    if n < 3: return float('nan')
    ma, mb = sum(a) / n, sum(b) / n
    sa = math.sqrt(sum((x - ma) ** 2 for x in a)); sb = math.sqrt(sum((y - mb) ** 2 for y in b))
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (sa * sb) if sa and sb else float('nan')


def main():
    work = tempfile.mkdtemp(prefix='ims-fc-hour-')
    for src in ('archive/', 'public/obs', 'public/stations.json'):
        subprocess.run(['rsync', '-a', f'{HOST}:{DATA}/{src}', f'{work}/' + ('arch/' if src == 'archive/' else '')], check=True)
    st = [s for s in json.load(open(f'{work}/stations.json')) if not s.get('irregular') and not s.get('norain')]
    idx = {str(p['lid']): p for p in get(SITE + 'fc/index.json')['places']}
    runs = [(os.path.basename(r)[3:16], json.load(gzip.open(r))) for r in sorted(glob.glob(f'{work}/arch/fc-*.json.gz'))]

    P = []  # (place lid, place, gauge obs)
    for lid, p in idx.items():
        n = min(st, key=lambda s: km(p, s))
        if km(p, n) <= 5 and os.path.exists(f"{work}/obs/{n['id']}.json"):
            P.append((lid, p, json.load(open(f"{work}/obs/{n['id']}.json"))))

    def gauge(obs, local_start):  # rain in the local hour [local_start, +1h); obs is indexed by UTC hour start
        t0 = dt.datetime.strptime(obs['start'], '%Y-%m-%dT%H')
        i = int(((local_start - IST) - t0).total_seconds() // 3600)
        return obs['rain'][i] if 0 <= i < len(obs['rain']) else None

    def score(series):
        out, n, wet = {}, 0, 0
        for L in LAGS:
            a, b = [], []
            for obs, ser in series:
                for T, v in ser.items():
                    x = gauge(obs, T - dt.timedelta(hours=1) + dt.timedelta(hours=L))
                    if x is not None and v is not None: a.append(v); b.append(x)
            out[L] = corr(a, b)
            if L == 0: n, wet = len(a), sum(1 for x in b if x >= 0.1)
        return out, n, wet

    def line(name, res):
        c, n, wet = res
        best = max(c, key=lambda L: -1 if math.isnan(c[L]) else c[L])
        cells = '  '.join(f'[T{L - 1:+d},T{L:+d}) {c[L]:.3f}' for L in LAGS)
        print(f'{name:28s} {cells}   n={n} wet={wet}  peak: [T{best - 1:+d},T{best:+d})')
        return best

    # IMS: for each hour, the latest run issued at least an hour before it
    ims = []
    for lid, p, obs in P:
        best = {}
        for issued, r in runs:
            pr = r['places'].get(lid)
            if not pr: continue
            iss = dt.datetime.strptime(issued, '%Y-%m-%dT%H') + IST
            for t, v in zip(pr['time'], pr['rain']):
                T = dt.datetime.strptime(t, '%Y-%m-%dT%H:%M')
                if T - dt.timedelta(hours=1) >= iss: best[T] = v
        ims.append((obs, best))
    print(f'{len(runs)} IMS runs, {runs[0][0]} .. {runs[-1][0]} UTC; {len(P)} towns with a gauge within 5 km\n')
    ims_peak = line('IMS forecast', score(ims))

    days = max(1, min(92, (dt.datetime.utcnow() - dt.datetime.strptime(runs[0][0], '%Y-%m-%dT%H')).days + 1))
    q = {'latitude': ','.join(str(p['lat']) for _, p, _ in P), 'longitude': ','.join(str(p['lon']) for _, p, _ in P),
         'hourly': 'precipitation', 'timezone': 'Asia/Jerusalem', 'past_days': days, 'forecast_days': 1}
    ok = 0
    for m in MODELS:
        om = get('https://api.open-meteo.com/v1/forecast?' + urllib.parse.urlencode({**q, 'models': m}))
        ser = [(obs, {dt.datetime.strptime(t, '%Y-%m-%dT%H:%M'): v for t, v in zip(o['hourly']['time'], o['hourly']['precipitation'])})
               for (_, _, obs), o in zip(P, om)]
        ok += line('Open-Meteo ' + m + ' (known T-1..T)', score(ser)) == 0
    print(f'\ncalibration: {ok}/{len(MODELS)} Open-Meteo models peak at [T-1,T)')
    if ok >= len(MODELS) - 1:
        print('verdict: calibration holds; IMS rain at T covers', '[T-1,T) (hour ending, like Open-Meteo)' if ims_peak == 0
              else '[T,T+1) (hour starting)' if ims_peak == 1 else f'an unexpected hour (peak {ims_peak - 1:+d}..{ims_peak:+d})')
    else:
        print('verdict: inconclusive; the method cannot yet recover the known Open-Meteo convention (need more rain events)')


if __name__ == '__main__':
    sys.exit(main())
