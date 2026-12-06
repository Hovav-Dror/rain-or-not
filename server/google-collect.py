#!/usr/bin/env python3
"""Google Weather (Maps Platform Weather API) for the weather site. Runs from cron on the server every 3 hours.

The API needs a key with billing, so it can't be called from the browser: this script fetches the hourly forecast
for a short list of places (google-places.json next to it) and publishes it as static files, like the IMS forecast.

  google-collect.py          fetch every place, publish, and (if archiving is on) archive the run and rebuild leads
  google-collect.py leads    rebuild public/google/leads/ from the archive only

Key: $GOOGLE_WEATHER_KEY, or the file ~/.google-weather-key (one line, chmod 600). It is sent in the
X-Goog-Api-Key header, so it never shows up in a URL or a log line.

Cost: one request per page of 24 hours, so hours=48 is 2 requests per place per run: three places run hourly are
about 4,500 requests a month, every 3 hours about 1,500 (the Weather API's free tier was 10,000 a month in Dec 2026).
Check the price before adding places.

google-places.json:
  {"hours": 48, "archive": false, "places": [{"id": "ramat-aviv", "name": "רמת אביב", "lat": 32.113, "lon": 34.804}]}
  archive: keep every run in DATA/archive/google-*.json.gz and build leads, so the site can score Google in the
  hindcast and statistics tabs. Off by default: check that the Maps Platform terms allow keeping the forecasts.

Writes into DATA (default /srv/static/weather-data):
  public/google/index.json     {"issued", "places": [{id, name, lat, lon}]}
  public/google/<id>.json      {"issued", "name", "time": [local "YYYY-MM-DDTHH:00"], "rain": [mm], "chance": [%],
                               "temp": [], "feel": [], "cond": [Google condition type]}; value i = the hour starting
                               at time[i], the same convention as public/fc/<lid>.json
  public/google/leads/<id>.json  {"from", "leads": {"0": {day: [24]}, "1": {...}, ...}}: lead L >= 1 as the IMS leads
                               (the last run issued before the day began, minus L-1 days); lead 0 = for each hour,
                               the last run issued before that hour began. Missing hours are null.
Data: Google Weather. Python 3 standard library only.
"""
from zoneinfo import ZoneInfo
import datetime as dt, gzip, json, os, sys, time, urllib.error, urllib.parse, urllib.request

DATA = os.environ.get('IMS_DATA', '/srv/static/weather-data')
HERE = os.path.dirname(os.path.abspath(__file__))
URL = 'https://weather.googleapis.com/v1/forecast/hours:lookup'
JERUSALEM = ZoneInfo('Asia/Jerusalem')
MAX_LEAD = 7


def key():
    k = os.environ.get('GOOGLE_WEATHER_KEY')
    if not k:
        try:
            with open(os.path.expanduser('~/.google-weather-key')) as f: k = f.read().strip()
        except FileNotFoundError:
            pass
    if not k: sys.exit('no key: set $GOOGLE_WEATHER_KEY or write it to ~/.google-weather-key')
    return k


def save(path, obj, gz=False):
    """Write atomically, so nginx never serves half a file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    data = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
    with (gzip.open if gz else open)(tmp, 'wb') as f: f.write(data)
    os.replace(tmp, path)


def fetch(k, lat, lon, hours):
    """All forecast hours for one place, following the 24-hour pages."""
    out, token = [], None
    while True:
        q = {'location.latitude': lat, 'location.longitude': lon, 'hours': hours, 'pageSize': 24, 'unitsSystem': 'METRIC'}
        if token: q['pageToken'] = token
        req = urllib.request.Request(URL + '?' + urllib.parse.urlencode(q), headers={'X-Goog-Api-Key': k})
        for a in range(3):
            try:
                with urllib.request.urlopen(req, timeout=30) as r: j = json.loads(r.read())
                break
            except urllib.error.HTTPError as e:
                body = e.read()[:300].decode('utf-8', 'replace')
                if e.code < 500 or a == 2: raise RuntimeError(f'HTTP {e.code}: {body}')
            except Exception as e:
                if a == 2: raise
            time.sleep(5 * (a + 1))
        out += j.get('forecastHours', [])
        token = j.get('nextPageToken')
        if not token or len(out) >= hours: return out


def val(h, *path):
    for p in path:
        h = h.get(p) if isinstance(h, dict) else None
    return h


def run():
    cfg = json.load(open(f'{HERE}/google-places.json', encoding='utf-8'))
    k = key()
    issued = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    index, archive = [], {}
    for p in cfg['places']:
        try:
            hrs = fetch(k, p['lat'], p['lon'], cfg.get('hours', 48))
        except Exception as e:
            print('skip', p['id'], e, file=sys.stderr); continue
        t = [dt.datetime.fromisoformat(val(h, 'interval', 'startTime').replace('Z', '+00:00')).astimezone(JERUSALEM).strftime('%Y-%m-%dT%H:00') for h in hrs]
        out = {'issued': issued, 'name': p['name'], 'time': t,
               'rain': [val(h, 'precipitation', 'qpf', 'quantity') for h in hrs],
               'chance': [val(h, 'precipitation', 'probability', 'percent') for h in hrs],
               'temp': [val(h, 'temperature', 'degrees') for h in hrs],
               'feel': [val(h, 'feelsLikeTemperature', 'degrees') for h in hrs],
               'cond': [val(h, 'weatherCondition', 'type') for h in hrs]}
        if not hrs: continue
        save(f"{DATA}/public/google/{p['id']}.json", out)
        index.append({k2: p[k2] for k2 in ('id', 'name', 'lat', 'lon')})
        archive[p['id']] = {'time': t, 'rain': out['rain']}
    if not index: sys.exit('no place fetched')
    save(f'{DATA}/public/google/index.json', {'issued': issued, 'places': index})
    print(f'google: {len(index)} places')
    if cfg.get('archive'):
        save(f'{DATA}/archive/google-{issued[:13]}.json.gz', {'issued': issued, 'places': archive}, gz=True)
        leads()


def leads():
    adir = f'{DATA}/archive'
    runs = sorted(f for f in os.listdir(adir) if f.startswith('google-') and f.endswith('.json.gz')) if os.path.isdir(adir) else []
    out = {}  # id -> lead -> day -> 24 values; runs oldest first, so a later run overwrites an earlier one
    for f in runs:
        try:
            with gzip.open(f'{adir}/{f}', 'rb') as fh: j = json.loads(fh.read())
        except Exception as e:
            print('skip', f, e, file=sys.stderr); continue
        issued = dt.datetime.strptime(j['issued'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)
        for pid, p in j['places'].items():
            at = dict(zip(p['time'], p['rain']))
            for day in sorted({t[:10] for t in p['time']}):
                start = dt.datetime.strptime(day, '%Y-%m-%d').replace(tzinfo=JERUSALEM)
                vals = [at.get(f'{day}T{h:02d}:00') for h in range(24)]
                for L in range(1, MAX_LEAD + 1):
                    if issued < start - dt.timedelta(days=L - 1) and all(v is not None for v in vals):
                        out.setdefault(pid, {}).setdefault(str(L), {})[day] = vals
                d0 = out.setdefault(pid, {}).setdefault('0', {}).setdefault(day, [None] * 24)
                for h in range(24):
                    hs = start.replace(hour=h)  # local wall-clock hour (a DST change hour is off by one: harmless)
                    if vals[h] is not None and issued < hs: d0[h] = vals[h]
    for pid, ls in out.items():
        days = [d for l in ls.values() for d in l]
        save(f'{DATA}/public/google/leads/{pid}.json', {'from': min(days), 'leads': ls})
    print(f'google leads: {len(out)} places from {len(runs)} runs')


if __name__ == '__main__':
    leads() if sys.argv[1:] == ['leads'] else run()
