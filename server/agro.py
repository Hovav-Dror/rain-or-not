"""Import OVER's daily agricultural observations, never ten-minute or forecast values."""
import csv
import datetime as dt
import io
import json
import re
import sqlite3
import tempfile
import time
import urllib.error
from contextlib import closing
import urllib.parse
import urllib.request
from pathlib import Path

from local_history import TZ, describe, read, valid, write

BASE = 'https://www.over.org.il/api/'
STATIONS = BASE + 'tables/append_agromet_stations_8a8aad9b_e795ec6f/features?limit=500'
DAILY = BASE + 'append/3cec12b4-a9c7-46ae-80b8-6f8fb701e68f/'
FIELDS = {
    'טמפרטורה מקסימום (°C)': ('hi', -60, 65),
    'טמפרטורה מינמום (°C)': ('lo', -60, 65),
    'לחות יחסית מקסימום (%)': ('rhHi', 0, 100),
    'לחות יחסית מינמום (%)': ('rhLo', 0, 100),
    'קרינה מקסימלית (וואט)': ('peakSolar', 0, 2000),
    "קרינה מצטברת (מגה ג'ואל)": ('solar', 0, 60),
    'משקעים מצטברים (מ"מ)': ('rain', 0, 1000),
    'מהירות רוח ממוצעת (קמ"ש)': ('avgWind', 0, 300),
    'משבי רוח (קמ"ש)': ('gusts', 0, 400),
    'משב רוח מקסמילי (קמ"ש)': ('gust', 0, 400),
    'התאדות פנמן (מ"מ)': ('evap', 0, 50),
    'שעות קור': ('cold', 0, 25)
}


def number(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def stations(obj):
    result = {}
    for f in obj['features']:
        p = f['properties']
        sid = p['מזהה תחנה']
        if p['סוג תחנה'] != 'יומי' or not re.fullmatch('[a-zA-Z0-9_-]+', sid):
            continue
        lat, lon = number(p['lat']), number(p['lon'])
        if not (lat and lon and 29 < lat < 34 and 34 < lon < 36.5):
            lat = lon = None  # available by name only
        if sid in result and not lat:
            continue
        result[sid] = dict(he=p['שם תחנה'], lat=lat, lon=lon,
                           height=valid(number(p.get("גובה (מ')")), -500, 3000))
    if not result or obj.get('exceededTransferLimit'):
        raise ValueError('Incomplete station list')
    return result


def normalize(r):
    row = {}
    for col, (key, low, high) in FIELDS.items():
        v = valid(number(r.get(col)), low, high)
        if v is not None:
            row[key] = v
    for lo, hi in [('lo', 'hi'), ('rhLo', 'rhHi')]:
        if lo in row and hi in row and row[lo] > row[hi]:
            del row[lo], row[hi]
    return row


def pack(rows):
    """Store one set of field names per station and a compact date offset per observation."""
    keys = sorted({k for row in rows.values() for k in row})
    start = dt.date.fromisoformat(min(rows))
    values = []
    for d in sorted(rows):
        v = [rows[d].get(k) for k in keys]
        values.append([(dt.date.fromisoformat(d)-start).days] +
                      [int(x) if x is not None and x == int(x) else x for x in v])
    return dict(start=str(start), keys=keys, values=values)


def unpack(obj):
    if 'values' not in obj:
        return obj
    start = dt.date.fromisoformat(obj['start'])
    return {str(start+dt.timedelta(days=v[0])): {k:x for k,x in zip(obj['keys'],v[1:]) if x is not None}
            for v in obj['values']}


def ingest(dest, sites, records, today):
    # A full import can span years. Stage on disk before publishing, then merge one station at a time.
    with tempfile.TemporaryDirectory(prefix='rain-agro-') as tmp, closing(sqlite3.connect(str(Path(tmp)/'days.db'))) as db:
        db.execute('CREATE TABLE days (sid TEXT, day TEXT, data TEXT, PRIMARY KEY(sid, day)) WITHOUT ROWID')
        for rec in records:
            sid = rec['מזהה תחנה']
            if sid not in sites:
                continue
            day = dt.date.fromisoformat(rec['תאריך'][:10])
            if day >= today:
                continue
            row = normalize(rec)
            if row:
                db.execute('INSERT OR REPLACE INTO days VALUES (?,?,?)', (sid,str(day),json.dumps(row)))
        if not db.execute('SELECT 1 FROM days LIMIT 1').fetchone():
            raise ValueError('No valid daily observations')
        index = []
        prior = {s['key']:s for s in read(dest/'agro.json', [])}
        for sid, site in sites.items():
            key = 'agro-' + sid
            path = dest / (key + '.json')
            changes = {d:json.loads(v) for d,v in db.execute('SELECT day,data FROM days WHERE sid=?',(sid,))}
            if not changes and key in prior and path.exists():
                index.append(prior[key])
                continue
            rows = unpack(read(path, {}))
            if any(rows.get(day) != row for day,row in changes.items()):
                rows.update(changes)
                write(path, pack(rows))
            if rows:
                index.append(describe(key, site, rows))
    # A temporary omission in the station catalogue must not hide archived series.
    index.extend(s for key,s in prior.items() if key[5:] not in sites)
    if index != list(prior.values()):
        write(dest/'agro.json', index)
    print('agro:', len(index), 'stations through', max(s['last'] for s in index))


def fetch(url):
    request = urllib.request.Request(url, headers={'User-Agent': 'weather (numbersguys.com/weather)'})
    return urllib.request.urlopen(request, timeout=120)


PAGE_SIZE = 500


def page(offset=0, station=None):
    # first_seen can be identical for years of imported history. Sort by measurement date.
    params = dict(limit=PAGE_SIZE, offset=offset, sort='תאריך', order='desc', current='true')
    if station:
        params['q'] = station
    url = DAILY+'rows?'+urllib.parse.urlencode(params)
    for attempt in range(3):
        try:
            with fetch(url) as f:
                return json.load(f)
        except (OSError, TimeoutError) as exc:
            if attempt == 2 or (isinstance(exc, urllib.error.HTTPError) and
                                exc.code != 429 and exc.code < 500):
                raise
            delay = exc.headers.get('Retry-After') if isinstance(exc, urllib.error.HTTPError) and exc.headers else None
            time.sleep(int(delay) if delay and delay.isdigit() else 10*(attempt+1))


def archive_rows(sites):
    """Page by station. OVER's q searches substrings in every field."""
    first = True
    for sid in sites:
        offset = 0
        total = None
        seen = set()
        while True:
            if not first:
                time.sleep(2.5)
            first = False
            data = page(offset, sid)
            rows = data['rows']
            if total is None:
                total = data['total']
            if data['total'] != total or data['offset'] != offset or len(rows) != min(PAGE_SIZE, total-offset):
                raise ValueError(f'Incomplete or changing archive for {sid} at offset {offset}')
            for r in rows:
                if r['מזהה תחנה'] != sid:
                    continue
                day = r['תאריך'][:10]
                if day in seen:
                    raise ValueError(f'Repeated date for {sid}: {day}')
                seen.add(day)
                yield r
            offset += len(rows)
            if offset >= total:
                break


def sync(root, full=False):
    today = dt.datetime.now(TZ).date()
    dest = Path(root)/'public/history'
    old = read(dest/'agro.json', [])
    marker = dest/'agro-full.json'
    retry = read(marker, {})
    latest = max((s['last'] for s in old), default='')
    need_full = not retry.get('complete')
    if not full and latest >= str(today-dt.timedelta(days=1)) and (
            not need_full or retry.get('attempt') == str(today)):
        return
    with fetch(STATIONS) as f:
        sites = stations(json.load(f))
    if full or (need_full and retry.get('attempt') != str(today)):
        try:
            with fetch(DAILY+'download.csv?current=true') as f:
                ingest(dest, sites, csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig')), today)
            write(marker, dict(attempt=str(today), complete=True))
            return
        except (OSError, ValueError, KeyError, csv.Error) as e:
            if full:
                print('agro CSV unavailable, paging by station:', e)
                ingest(dest, sites, archive_rows(sites), today)
                write(marker, dict(attempt=str(today), complete=True))
                return
            print('agro archive unavailable, trying recent days:', e)
            write(marker, dict(attempt=str(today), complete=False))
    # With a seeded archive this is the only scheduled path. Never re-fetch all
    # years on a busy server just because upstream publication was delayed.
    data = page()
    rows = data['rows']
    if 'total' in data and len(rows) != min(PAGE_SIZE, data['total']):
        raise ValueError('Incomplete recent observations')
    if not rows:
        raise ValueError('Empty recent observations')
    if latest and not need_full:
        # Dates tie at page boundaries. Overlap by at least one full day of stations.
        step = PAGE_SIZE-len(sites)
        offset = 0
        while rows[-1]['תאריך'][:10] > latest and offset + PAGE_SIZE < data.get('total', 0):
            if step <= 0 or offset >= 10*step:
                raise ValueError('Gap exceeds daily catch-up budget. Rebuild archive locally.')
            offset += step
            time.sleep(2.5)
            next_page = page(offset)
            if (next_page.get('total') != data['total'] or next_page.get('offset') != offset or
                    len(next_page['rows']) != min(PAGE_SIZE, data['total'] - offset)):
                raise ValueError('Daily archive changed during update')
            rows.extend(next_page['rows'])
    ingest(dest, sites, rows, today)
