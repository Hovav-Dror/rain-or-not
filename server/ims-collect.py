#!/usr/bin/env python3
"""Collect Israel Meteorological Service (IMS) data for the weather site. Runs from cron on the server.

  ims-collect.py obs   every 20 minutes: rain gauges from the open 10-minute feed (last hour only),
                       kept as hourly totals per station, so an archive builds up from the first run.
  ims-collect.py fc    every 3 hours: IMS hourly forecast per town (the feed behind ims.gov.il city pages),
                       published for the site and archived per run, so IMS can later be scored like the models.

Writes into DATA (default /srv/static/weather-data):
  public/stations.json        gauge stations with coordinates and the first hour collected
  public/obs/<station>.json   {"start": "YYYY-MM-DDTHH" UTC, "rain": [...], "temp": [...], "feel": [...]}
                              index i = the UTC hour start+i: rain total in that hour (only if all six 10-minute values
                              arrived); temp and feel (apparent temperature) at the end of that hour
  public/fc/index.json        forecast places [{lid, name, lat, lon}] and the time of the last run
  public/fc/<lid>.json        {"issued", "time": [local "YYYY-MM-DDTHH:00"], "rain": [], "temp": [], "chance": []}
  raw/obs-recent.json         10-minute values of the last two days, so a later run can complete an hour
  archive/fc-YYYY-MM-DDTHH.json.gz  every forecast run (rain and temperature per place)
public/ is served at https://numbersguys.com/weather/ims/ (deploy.sh links it into each release).
Data: Israel Meteorological Service. Python 3 standard library only.
"""
from zoneinfo import ZoneInfo
import datetime as dt, gzip, json, math, os, sys, time, urllib.request, xml.etree.ElementTree as ET

DATA = os.environ.get('IMS_DATA', '/srv/static/weather-data')
HERE = os.path.dirname(os.path.abspath(__file__))
UA = {'User-Agent': 'Mozilla/5.0 (compatible; weather-compare/1.0)'}
OBS_URL = 'https://ims.gov.il/sites/default/files/ims_data/xml_files/imslasthour.xml'
PLACES_URL = 'https://ims.gov.il/he/city_portal/1'
FC_URL = 'https://ims.gov.il/he/forecast_data/{}'
WARN_URL = 'https://ims.gov.il/he/warnings'
IST = dt.timezone(dt.timedelta(hours=2))  # the 10-minute feed is always in Israel standard (winter) time


def get(url, tries=4):
    for a in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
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
    root = ET.fromstring(get(OBS_URL))
    touched = {}  # station -> set of hour keys
    irregular = set()
    raw = load(f'{DATA}/raw/obs-recent.json', {})
    for o in root.iter('Observation'):
        rain = (o.findtext('Rain') or '').strip()
        if rain == '': continue
        stn = o.findtext('stn_num').strip()
        end = dt.datetime.fromisoformat(o.findtext('time_obs').strip()).replace(tzinfo=IST).astimezone(dt.timezone.utc)
        if end.minute % 10:  # a station reporting off the 10-minute grid: its values can't be tiled into hours safely
            irregular.add(int(stn)); continue
        start = end - dt.timedelta(minutes=10)            # a 10-minute value belongs to the hour it started in
        hk, slot = hour_key(start), start.minute // 10    # slot 0..5
        t = num(o.findtext('TD'))
        raw.setdefault(stn, {}).setdefault(hk, {})[str(slot)] = {
            'r': float(rain), 't': t, 'f': apparent(t, num(o.findtext('RH')), num(o.findtext('WS')))}
        touched.setdefault(stn, set()).add(hk)
    old = hour_key(dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=48))
    for hrs in raw.values():
        for hk in [k for k in hrs if k < old]: del hrs[k]
    save(f'{DATA}/raw/obs-recent.json', raw)

    stations = {s['id']: s for s in load(f'{DATA}/public/stations.json', None) or load(f'{HERE}/ims-stations.json', [])}
    for i in irregular:
        if i in stations: stations[i]['irregular'] = True  # the site skips these as "actual" rain
    for stn, hours in touched.items():
        path = f'{DATA}/public/obs/{stn}.json'
        cur = load(path, None)
        for hk in sorted(hours):
            slots = {k: (v if isinstance(v, dict) else {'r': v}) for k, v in raw[stn][hk].items()}
            vals = {'rain': round(sum(v['r'] for v in slots.values()), 2) if len(slots) == 6 else None,  # complete hours only
                    'temp': slots.get('5', {}).get('t'), 'feel': slots.get('5', {}).get('f')}       # at the end of the hour
            t = dt.datetime.strptime(hk, '%Y-%m-%dT%H')
            if cur is None: cur = {'start': hk, 'rain': []}
            i = int((t - dt.datetime.strptime(cur['start'], '%Y-%m-%dT%H')).total_seconds() // 3600)
            if i < 0: continue
            for k, v in vals.items():
                arr = cur.setdefault(k, [])
                arr.extend([None] * (i + 1 - len(arr)))
                arr[i] = v
        save(path, cur)
        s = stations.get(int(stn))
        if s is not None and 'from' not in s: s['from'] = cur['start']
    save(f'{DATA}/public/stations.json', sorted(stations.values(), key=lambda s: s['id']))
    print(f'obs: {len(touched)} stations updated')
    try: warn()  # runs with obs (every 20 minutes), so no extra cron line is needed
    except Exception as e: print('warn failed:', e, file=sys.stderr)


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


def fc():
    places = json.loads(get(PLACES_URL))['data']['locations'].values()
    places = [p for p in places if p.get('is_park') != '1']  # towns only; nature reserves are skipped
    if os.environ.get('IMS_LIMIT'): places = places[:int(os.environ['IMS_LIMIT'])]  # for testing
    issued = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    index, archive = [], {}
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
        save(f"{DATA}/public/fc/{p['lid']}.json", out)
        index.append({'lid': int(p['lid']), 'name': p['name'], 'lat': float(p['lat']), 'lon': float(p['lon'])})
        archive[p['lid']] = {k: out[k] for k in ('time', 'rain', 'temp')}
        time.sleep(1.5)  # be gentle with ims.gov.il
    save(f'{DATA}/public/fc/index.json', {'issued': issued, 'places': index})
    save(f"{DATA}/archive/fc-{issued[:13]}.json.gz", {'issued': issued, 'places': archive}, gz=True)
    print(f'fc: {len(index)} places')


if __name__ == '__main__':
    {'obs': obs, 'fc': fc}[sys.argv[1]]()
