"""Private radar replay archive, independent of the live feed and the old timed trial."""
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import shutil
import sqlite3
import zlib

MAX_BYTES = 512 * 1024**2
KEEP = timedelta(days=30)
UTC = timezone.utc


def stations(root):
    return [s for s in json.loads((Path(root) / 'public/stations.json').read_text())
            if not s.get('norain') and not s.get('irregular') and s.get('lat') is not None
            and s.get('lon') is not None]


def slots(hours):
    for hour, values in hours.items():
        start = datetime.fromisoformat(hour).replace(tzinfo=UTC)
        for key, v in values.items():
            if isinstance(v, dict):
                yield start + timedelta(minutes=10*(int(key)+1)), v


def wind(samples, now):
    # Only consecutive, completed readings. Direction in calm conditions is unreliable.
    values = sorted((t, v) for t, v in samples if now-timedelta(minutes=80) <= t <= now)[-3:]
    if len(values) < 3 or now-values[-1][0] > timedelta(minutes=60):
        return None
    if values[-1][0]-values[0][0] != timedelta(minutes=20):
        return None
    speeds = [v.get('wind') for _, v in values]
    if any(s is None or not math.isfinite(s) or s < 5 for s in speeds):
        return None
    dirs = [v.get('wd') for _, v in values]
    if any(d is None or not 0 <= d <= 360 for d in dirs):
        return None
    turns = [abs((a-b+180) % 360-180) for a,b in zip(dirs,dirs[1:])]
    std = [v['wd_std'] for _,v in values if v.get('wd_std') is not None]
    return dict(turn=round(max(turns),1), change=round(max(speeds)-min(speeds),1),
                sigma=max(std, default=None), at=int(values[-1][0].timestamp()))


def wind_at_issue(root, issued):
    now = datetime.fromisoformat(issued.replace('Z', '+00:00'))
    raw = json.loads((Path(root) / 'raw/obs-recent.json').read_text())
    result = []
    for s in stations(root):
        w = wind(slots(raw.get(str(s['id']), {})), now)
        if w:
            result.append(dict(id=s['id'], lat=s['lat'], lon=s['lon'], **w))
    return result


def record(root, out):
    from zoneinfo import ZoneInfo
    folder = Path(root) / 'raw/rain-replay'
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if shutil.disk_usage(folder).free < 1024**3:
        raise OSError('less than 1 GiB free')
    stamp = datetime.fromisoformat(out['issued'].replace('Z', '+00:00'))
    scan = datetime.fromisoformat(out['time']).replace(tzinfo=ZoneInfo('Asia/Jerusalem'))
    # Avoid ambiguous wall-clock scans during DST fallback.
    if scan.utcoffset() != scan.replace(fold=1).utcoffset():
        return
    key = int(scan.timestamp())
    if not 0 <= stamp.timestamp()-key <= 1800:
        return
    payload = zlib.compress(json.dumps(out, separators=(',', ':')).encode(), 3)
    with sqlite3.connect(folder/'frames.db', timeout=2) as db:
        db.execute('CREATE TABLE IF NOT EXISTS frames(t INTEGER PRIMARY KEY, data BLOB NOT NULL)')
        db.execute('DELETE FROM frames WHERE t < ?', (int((stamp-KEEP).timestamp()),))
        db.execute('INSERT OR IGNORE INTO frames VALUES(?,?)', (key, payload))
        # Evict only rows created by this collector. SQLite reuses the released pages.
        size = db.execute('SELECT SUM(length(data)) FROM frames').fetchone()[0]
        if size > MAX_BYTES:
            for t, length in db.execute('SELECT t,length(data) FROM frames ORDER BY t'):
                size -= length
                if size <= MAX_BYTES:
                    db.execute('DELETE FROM frames WHERE t<=?', (t,))
                    break


def scans(root, begin, end):
    path = Path(root)/'raw/rain-replay/frames.db'
    if not path.exists():
        return
    with sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True) as db:
        for t, blob in db.execute('SELECT t,data FROM frames WHERE t>=? AND t<? ORDER BY t',
                                  (begin.timestamp(), end.timestamp())):
            yield t, json.loads(zlib.decompress(blob))
