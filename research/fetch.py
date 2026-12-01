"""One-off research: fetch Open-Meteo previous-runs + ERA5 for 12 places, winters since Feb 2024.
Caches every response as JSON next to this script, so reruns don't hit the API again."""
import json, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache'); os.makedirs(CACHE, exist_ok=True)

PLACES = {
    'נהריה': (33.0089, 35.0981), 'חיפה': (32.7940, 34.9896), 'צפת': (32.9646, 35.4960),
    'קצרין': (32.9928, 35.6900), 'טבריה': (32.7922, 35.5312), 'עפולה': (32.6078, 35.2897),
    'נתניה': (32.3215, 34.8532), 'רמת אביב': (32.1130, 34.8040), 'ירושלים': (31.7683, 35.2137),
    'אשקלון': (31.6688, 34.5743), 'באר שבע': (31.2520, 34.7915), 'אילת': (29.5577, 34.9519),
}
MODELS = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'meteofrance_seamless']
SEASONS = [('2024-02-04', '2024-04-30'), ('2024-10-01', '2025-04-30'), ('2025-10-01', '2026-04-30'), ('2026-10-01', '2026-11-25')]
LEADS = [1, 3, 5]  # plus same-day 'precipitation'

def url(kind, lat, lon, start, end, model):
    base = {'latitude': f'{lat:.4f}', 'longitude': f'{lon:.4f}', 'timezone': 'Asia/Jerusalem',
            'start_date': start, 'end_date': end, 'models': model}
    if kind == 'prev':
        base['hourly'] = ','.join(['precipitation'] + [f'precipitation_previous_day{L}' for L in LEADS])
        return 'https://previous-runs-api.open-meteo.com/v1/forecast?' + urllib.parse.urlencode(base)
    base['hourly'] = 'precipitation'
    return 'https://archive-api.open-meteo.com/v1/archive?' + urllib.parse.urlencode(base)

def get(job):
    kind, place, model, start, end = job
    lat, lon = PLACES[place]
    path = os.path.join(CACHE, f'{kind}_{lat:.4f}_{lon:.4f}_{model}_{start}.json')
    if os.path.exists(path):
        return 'cached'
    u = url(kind, lat, lon, start, end, model)
    for attempt in range(6):
        try:
            req = urllib.request.Request(u, headers={'User-Agent': 'research-script'})
            with urllib.request.urlopen(req, timeout=120) as r:
                data = json.load(r)
            json.dump(data, open(path, 'w'))
            return 'ok'
        except urllib.error.HTTPError as e:
            wait = 30 if e.code == 429 else 5 * (attempt + 1)
            print(f'{e.code} {place} {model} {start}; retry in {wait}s', flush=True)
            time.sleep(wait)
        except Exception as e:
            print(f'err {place} {model} {start}: {e}; retry', flush=True)
            time.sleep(5 * (attempt + 1))
    return 'FAILED'

jobs = [('prev', p, m, s, e) for p in PLACES for m in MODELS for s, e in SEASONS] + \
       [('era5', p, 'era5_seamless', s, e) for p in PLACES for s, e in SEASONS]
print(len(jobs), 'jobs', flush=True)
done = 0
with ThreadPoolExecutor(3) as ex:
    for res in ex.map(get, jobs):
        done += 1
        if res == 'FAILED' or done % 25 == 0:
            print(done, res, flush=True)
print('finished', flush=True)
