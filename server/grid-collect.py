#!/usr/bin/env python3
"""Rain grid over Israel for the site's map tab. Runs from cron on the server every 3 hours.

One Open-Meteo request per model for a 0.25-degree grid (17 x 9 points, 29.5-33.5 N, 34-36 E; about the
resolution of the global models), hourly precipitation from 48 hours ago to 7 days ahead. Browsers then load one small file per
model instead of asking Open-Meteo for every point themselves.

Writes DATA/public/grid/<model>.json (served at /weather/ims/grid/):
  {"issued", "lats": [...], "lons": [...], "time0": "YYYY-MM-DDTHH:00" (local, Asia/Jerusalem),
   "enc": "rle10", "p": [[point 0], [point 1], ...]}   points in row-major order: lats outer, lons inner.
Each point is its hourly series, compacted because most hours are dry (nginx doesn't gzip JSON here):
  n >= 0 -> one hour of n tenths of a mm;  -k -> k dry hours;  null -> no value.
Precipitation at hour T is the total for the hour ending at T (Open-Meteo's convention).
Past hours (past_days) are what Open-Meteo kept from earlier runs: each hour from the run nearest to it, so the
map's "what fell" is the models' first hours, at the same resolution as the forecast.
Data: Open-Meteo (CC BY 4.0). Python 3 standard library only.
"""
from zoneinfo import ZoneInfo
import datetime as dt, json, os, sys, time, urllib.parse, urllib.request

DATA = os.environ.get('IMS_DATA', '/srv/static/weather-data')
MODELS = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'meteofrance_seamless']
LATS = [round(29.5 + 0.25 * i, 2) for i in range(17)]
LONS = [round(34.0 + 0.25 * j, 2) for j in range(9)]
UA = {'User-Agent': 'Mozilla/5.0 (compatible; weather-compare/1.0)'}


def get(url, tries=4):
    for a in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return json.load(r)
        except Exception as e:
            if a == tries - 1: raise
            print('retry', e, file=sys.stderr); time.sleep(20 * (a + 1))


def save(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w') as f: json.dump(obj, f, separators=(',', ':'))
    os.replace(tmp, path)


def rle10(vals):
    out = []
    for v in vals:
        if v is None: out.append(None)
        elif round(v * 10) == 0:
            if out and isinstance(out[-1], int) and out[-1] < 0: out[-1] -= 1
            else: out.append(-1)
        else: out.append(round(v * 10))
    return out


def main():
    pts = [(a, b) for a in LATS for b in LONS]
    issued = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    for m in MODELS:
        q = {'latitude': ','.join(str(a) for a, _ in pts), 'longitude': ','.join(str(b) for _, b in pts),
             'hourly': 'precipitation', 'models': m, 'forecast_days': 7, 'past_days': 3, 'timezone': 'Asia/Jerusalem'}
        try:
            res = get('https://api.open-meteo.com/v1/forecast?' + urllib.parse.urlencode(q))
        except Exception as e:
            print('skip', m, e, file=sys.stderr); continue
        times = res[0]['hourly']['time']
        # Keep the last 48 hours, so the slider runs from two days ago into the forecast.
        since = (dt.datetime.now(ZoneInfo('Asia/Jerusalem')) - dt.timedelta(hours=48)).strftime('%Y-%m-%dT%H:00')
        start = next((i for i, t in enumerate(times) if t >= since), 0)
        p = [[None if v is None else round(v, 1) for v in r['hourly']['precipitation'][start:]] for r in res]
        while p and all(row and row[-1] is None for row in p):  # trailing hours beyond the model's range
            for row in p: row.pop()
        save(f'{DATA}/public/grid/{m}.json', {'issued': issued, 'lats': LATS, 'lons': LONS, 'time0': times[start],
                                              'enc': 'rle10', 'p': [rle10(row) for row in p]})
        time.sleep(20)  # Open-Meteo counts each point as a call (600 a minute)
    print('grid:', issued)


if __name__ == '__main__':
    main()
