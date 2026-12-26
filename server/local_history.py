"""Small daily station files. All dates are local. Missing readings are never zeros."""
import datetime as dt
import json
import math
import os
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo('Asia/Jerusalem')
UTC = dt.timezone.utc


def read(path, fallback=None):
    return json.loads(path.read_bytes()) if path.exists() else fallback


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False))
    os.replace(tmp, path)


def valid(v, low, high):
    if isinstance(v, (float, int)) and low <= v <= high:
        return round(v, 2)


def dew(t, rh):
    if valid(t, -60, 65) is None or not valid(rh, 0, 100):
        return None
    a = math.log(rh / 100) + 17.62 * t / (243.12 + t)
    return round(243.12 * a / (17.62 - a), 1)


def midnight(day):
    return dt.datetime.combine(day, dt.time.min, TZ).astimezone(UTC)


def daily(obs, raw, since, today):
    start = dt.datetime.fromisoformat(obs['start']).replace(tzinfo=UTC)
    day = max(start.astimezone(TZ).date(), since)
    result = {}
    while day < today:
        a, b = [int((midnight(d) - start).total_seconds() / 3600)
                for d in (day, day + dt.timedelta(days=1))]
        daykey = day.isoformat()
        day += dt.timedelta(days=1)
        if a < 0 or b > len(obs['rain']):
            continue
        row = {}
        rain = obs['rain'][a:b]
        if all(valid(v, 0, 500) is not None for v in rain):
            row['rain'] = round(sum(rain), 2)
        temps = obs.get('temp', [])[a:b]
        if len(temps) == b-a and all(valid(v, -60, 65) is not None for v in temps):
            row.update(lo=min(temps), hi=max(temps))
        if raw and today-day <= dt.timedelta(days=1):
            slots = [v for i in range(a,b) for v in raw.get(
                (start + dt.timedelta(hours=i)).strftime('%Y-%m-%dT%H'), {}).values() if isinstance(v, dict)]
            if slots and (len(slots) != (b-a)*6 or any(valid(v.get('r'), 0, 500) is None for v in slots)):
                row.pop('rain', None)
            for field, key, op in [('rh','rhLo',min), ('rh','rhHi',max), ('wind','wind',max),
                                   ('gust','gust',max), ('dew','dew',max), ('t','lo',min), ('t','hi',max),
                                   ('low','lo',min), ('high','hi',max)]:
                values = [v.get(field) for v in slots]
                if len(values) == (b-a)*6 and None not in values:
                    row[key] = op(values)
        if row:
            result[daykey] = row
    return result


def update_ims(root, stations, today=None, rebuild=False):
    root = Path(root)
    dest = root / 'public/history'
    now = dt.datetime.now(TZ)
    if today is None and not rebuild and now.hour < 1:
        return  # allow the last report of the previous day to arrive
    today = today or now.date()
    if not rebuild and read(dest / 'ims-date.json') == str(today):
        return
    recent = read(root / 'raw/obs-recent.json', {})
    index = []
    for st in stations:
        sid = str(st['id'])
        if st.get('irregular') or st.get('norain'):
            continue
        obs = read(root / 'public/obs' / (sid+'.json'))
        if not obs:
            continue
        path = dest / ('ims-'+sid+'.json')
        rows = read(path, {})
        since = dt.date.min
        if rows and not rebuild:
            since = min(today-dt.timedelta(days=1), dt.date.fromisoformat(max(rows))+dt.timedelta(days=1))
        for date, vals in daily(obs, recent.get(sid) if not rebuild else None, since, today).items():
            if rebuild and date in rows and 'rhHi' in rows[date]:
                vals.pop('lo', None)
                vals.pop('hi', None)
            if date in rows and not rebuild and date < str(today-dt.timedelta(days=1)):
                continue
            rows.setdefault(date, {}).update(vals)
        if rows:
            write(path, rows)
            index.append(describe('ims-'+sid, st, rows))
    if index:
        write(dest/'ims.json', index)
        write(dest/'ims-date.json', str(today))


def describe(key, st, rows):
    fields, counts = {}, {}
    for date in sorted(rows):
        for k in rows[date]:
            fields[k] = date
            counts[k] = counts.get(k, 0) + 1
    span = (dt.date.fromisoformat(max(rows))-dt.date.fromisoformat(min(rows))).days+1
    coverage = {k:round(n/span,2) for k,n in counts.items()}
    return dict(key=key, coverage=coverage, he=st['he'], lat=st['lat'], lon=st['lon'], height=st.get('height'),
                first=min(rows), last=max(rows), fields=fields)


def radar_hour(root, at, fc, box):
    """Keep one next-hour integral per station, never save a second radar grid."""
    if at.minute or len(fc) < 12:
        return
    folder = Path(root)/'public/history'
    sites = read(folder/'agro.json', []) + read(folder/'ims.json', [])
    merc = lambda lat: math.asinh(math.tan(math.radians(lat)))
    ny, nx = len(fc[0]), len(fc[0][0])
    path = Path(root)/'raw/station-radar.json'
    recent = read(path, {})
    day = str(at.date())
    if len(recent) and max(recent) > day:
        return
    hours = recent.setdefault(day, {})
    hour = str(at.hour)
    if hour in hours:
        return
    values = {}
    for s in sites:
        if 'rain' not in s['fields'] or s.get('lat') is None or s.get('lon') is None:
            continue
        y = math.floor(ny*(merc(box['n'])-merc(s['lat']))/(merc(box['n'])-merc(box['s'])))
        x = math.floor(nx*(s['lon']-box['w'])/(box['e']-box['w']))
        if 0 <= x < nx and 0 <= y < ny:
            values[s['key']] = round(sum(f[y][x] for f in fc[:12])/12, 3)
    if not values:
        return
    hours[hour] = values
    write(path, {k:recent[k] for k in sorted(recent)[-3:]})
    if len(hours) != 24 or midnight(at.date()+dt.timedelta(days=1))-midnight(at.date()) != dt.timedelta(days=1):
        return
    summary = folder/'radar.json'
    totals = read(summary, {})
    totals[day] = {k:round(sum(h[k] for h in hours.values()),2) for k in values if all(k in h for h in hours.values())}
    write(summary, {k:totals[k] for k in sorted(totals)[-90:]})
