"""Nightly verification of the five live models against IMS gauges. No API keys."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone, time
import argparse
import gzip
import json
import math
import os
from pathlib import Path
from statistics import median
import time as clock
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from local_history import write
from rain_archive import stations

TZ = ZoneInfo('Asia/Jerusalem')
UTC = timezone.utc
DAY = timedelta(days=1)
MODELS = ('ecmwf_ifs','gfs_seamless','icon_seamless','gem_seamless','meteofrance_seamless')
LEADS = (1,2,3,5)
WET = .1
ROOT = Path(os.getenv('IMS_DATA', '/srv/static/weather-data'))


def region(lat):
    return 'north' if lat >= 32.5 else 'south' if lat < 31.5 else 'center'


def season(d):
    return ('winter','spring','summer','autumn')[d.month % 12 // 3]


def midnight(day):
    return datetime.combine(day, time(), TZ).astimezone(UTC)


def valid(v):
    return isinstance(v, (float,int)) and math.isfinite(v) and v >= 0


def fetch(sites, model, first, end):
    fields = [f'precipitation_previous_day{n}' for n in LEADS]
    params = dict(latitude=','.join(str(s['lat']) for s in sites),
                  longitude=','.join(str(s['lon']) for s in sites),
                  timezone='GMT', models=model, start_date=first.date(), end_date=end.date(),
                  hourly=','.join(fields))
    req = Request('https://previous-runs-api.open-meteo.com/v1/forecast?'+urlencode(params),
                  headers={'User-Agent':'weather-compare/1.0'})
    with urlopen(req, timeout=90) as response:
        data = json.load(response)
    if isinstance(data,dict):
        data = [data]
    if len(data) != len(sites):
        raise ValueError('incomplete location batch')
    result = {}
    for s,item in zip(sites,data):
        if abs(item['latitude']-s['lat']) > .4 or abs(item['longitude']-s['lon']) > .4:
            raise ValueError('unexpected location order')
        h = item['hourly']
        for i, stamp in enumerate(h['time']):
            # Open-Meteo labels precipitation by the END of the interval.
            t = datetime.fromisoformat(stamp).replace(tzinfo=UTC)-timedelta(hours=1)
            if first <= t < end:
                result[s['id'],t] = [h[f][i] for f in fields]
    return result


def collect(root, start, end):
    sites = stations(root)
    first, stop = midnight(start), midnight(end)
    forecasts = []
    for m in MODELS:
        forecasts.append(fetch(sites, m, first, stop))
        print(m, len(forecasts[-1]), flush=True)
        clock.sleep(2)
    days = defaultdict(list)
    for site in sites:
        sid = site['id']
        f = root/f'public/obs/{sid}.json'
        if not f.exists():
            continue
        gauge = json.loads(f.read_bytes())
        origin = datetime.fromisoformat(gauge['start']).replace(tzinfo=UTC)
        for hour in range(int((stop-first).total_seconds()/3600)):
            t = first+timedelta(hours=hour)
            i = int((t-origin).total_seconds()/3600)
            if not 0 <= i < len(gauge['rain']) or not valid(gauge['rain'][i]):
                continue
            if any((sid,t) not in fc for fc in forecasts):
                continue
            values = [list(col) if all(map(valid,col)) else None
                      for col in zip(*(fc[sid,t] for fc in forecasts))]
            if any(values):
                days[t.astimezone(TZ).date()].append([sid,region(site['lat']),int(t.timestamp()),
                                                      gauge['rain'][i],values])
    folder = root/'raw/model-checks'
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    for day,rows in days.items():
        p = folder/f'{day}.json.gz'
        # Keep old valid pairs if a source temporarily loses part of its history.
        old = {(r[0],r[2]):r for r in load_day(root,day)}
        for row in rows:
            key = row[0],row[2]
            if key in old:
                row[4] = [a or b for a,b in zip(row[4],old[key][4])]
            old[key] = row
        tmp = p.with_suffix('.tmp')
        tmp.write_bytes(gzip.compress(json.dumps(list(old.values()),separators=(',',':')).encode()))
        tmp.replace(p)
    if not days:
        raise ValueError('no common station hours')


def load_day(root,day):
    p = root/f'raw/model-checks/{day}.json.gz'
    return json.loads(gzip.decompress(p.read_bytes())) if p.exists() else []


def empty():
    return {'n':0,'wet':0,'votes':[[0,0] for _ in range(6)],
            'scores':[dict(hit=0,miss=0,false=0,abs=0,start=0,stop=0,starts=0,stops=0,
                           heavy=[0,0,0],moderate=[0,0,0]) for _ in range(6)],
            'starts':0,'stops':0}


def score(out, obs, values, prior):
    actual = obs >= WET
    votes = sum(x >= WET for x in values)
    out['n'] += 1
    out['wet'] += actual
    out['votes'][votes][0] += actual
    out['votes'][votes][1] += 1
    start = prior is not None and prior[0] < WET <= obs
    stop = prior is not None and prior[0] >= WET > obs
    out['starts'] += start
    out['stops'] += stop
    extended = values + [median(values)]
    for i,(s,x) in enumerate(zip(out['scores'],extended)):
        s['abs'] += abs(x-obs)
        if actual or x >= WET:
            s['hit' if actual and x >= WET else 'miss' if actual else 'false'] += 1
        for field,threshold in (('moderate',1),('heavy',5)):
            if obs >= threshold or x >= threshold:
                s[field][0 if min(obs,x)>=threshold else 1 if obs>=threshold else 2] += 1
        if prior is not None:
            predicted_start = prior[1][i] < WET <= x
            predicted_stop = prior[1][i] >= WET > x
            s['starts'] += predicted_start
            s['stops'] += predicted_stop
            s['start'] += start and predicted_start
            s['stop'] += stop and predicted_stop
    return obs,extended


def calibration(daily, lead):
    # Expanding training set ends before the forecast could have been issued.
    # Validate a smoothed vote frequency on later rainy days before enabling it.
    prior = [[0,0] for _ in range(6)]
    queue = []
    base = adjusted = n = wet_days = trained_wet = 0
    for day, table in daily:
        while queue and queue[0][0] < day-lead*DAY:
            _,past = queue.pop(0)
            trained_wet += int(sum(v[0] for v in past)>0)
            for pair,(wet,total) in zip(prior,past):
                pair[0] += wet
                pair[1] += total
        if trained_wet >= 10:
            wet_days += int(sum(v[0] for v in table)>0)
            for k,(wet,total) in enumerate(table):
                a,b = prior[k]
                p = k/5
                q = (a+100*p)/(b+100) if b >= 100 else p
                base += wet*(1-p)**2+(total-wet)*p**2
                adjusted += wet*(1-q)**2+(total-wet)*q**2
                n += total
        queue.append((day,table))
    ok = wet_days >= 7 and n >= 2000 and adjusted < .98*base
    return dict(enabled=ok,n=n,wetDays=wet_days,raw=round(base/n,5) if n else None,
                calibrated=round(adjusted/n,5) if n else None)


def summary(root, end, days=90):
    groups = {}
    history = defaultdict(list)
    prev = {}
    for i in range(days,0,-1):
        day = end-i*DAY
        daily = defaultdict(lambda:[[0,0] for _ in range(6)])
        rows = sorted(load_day(root,day),key=lambda r:r[2])
        for sid,area,t,obs,cols in rows:
            for lead,values in zip(LEADS,cols):
                if not values:
                    continue
                previous = prev.get((sid,lead))
                pair = previous[1] if previous and previous[0]+3600==t else None
                for zone in ('all',area):
                    key = f'{zone}-{lead}'
                    for group in (key, f'{key}-{season(day)}'):
                        if group not in groups:
                            groups[group] = dict(empty(),first=str(day),days=0)
                        s = groups[group]
                        if s.get('last') != str(day):
                            s['days'] += 1
                            s['last'] = str(day)
                        current = score(s,obs,values,pair)
                    v = daily[key][sum(x>=WET for x in values)]
                    v[0] += obs>=WET
                    v[1] += 1
                prev[sid,lead] = t,current
        for key,table in daily.items():
            history[key].append((day,table))
    for key,s in groups.items():
        for c in s['scores']:
            c['mae'] = round(c.pop('abs')/s['n'],3)
        if key in history:
            s['check'] = calibration(history[key],int(key.split('-')[1]))
    return groups


def publish(root, end):
    groups = summary(root,end)
    if 'all-1' not in groups:
        raise ValueError('no verified forecasts')
    from rain_calibration import calibrate
    calibrate(root,end,groups,load_day,midnight,LEADS)
    report = dict(models=MODELS,groups=groups,threshold=WET)
    write(root/'public/model-skill.json',report)
    print('verified through',groups['all-1']['last'],'station hours',groups['all-1']['n'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--days',type=int,default=3,choices=range(1,32))
    parser.add_argument('--offline',action='store_true')
    args = parser.parse_args()
    today = datetime.now(TZ).date()
    if not args.offline:
        collect(ROOT,today-args.days*DAY,today)
    publish(ROOT,today)
