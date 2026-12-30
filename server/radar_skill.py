"""Publish daily radar verification. No station or user locations in the public output."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
from zoneinfo import ZoneInfo

from rain_archive import stations, slots, scans
from local_history import write

TZ = ZoneInfo('Asia/Jerusalem')
DAY = timedelta(days=1)


def verify(root, day, now):
    start = datetime.combine(day,datetime.min.time(),TZ)
    end = start + DAY
    raw = json.loads((root/'raw/obs-recent.json').read_bytes())
    gauges = {sid:{int(t.timestamp()):v['r'] for t,v in slots(hours)
                   if start < t <= end + timedelta(hours=1) and v.get('r') is not None}
              for sid,hours in raw.items()}
    meta = dict(sites=stations(root),gauges=gauges,end=end.timestamp(),latest=now.timestamp())
    script = Path(__file__).with_suffix('.js')
    with subprocess.Popen(['node',str(script)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as p:
        print(json.dumps(meta),file=p.stdin)
        for item in scans(root,start,end+timedelta(hours=2)):
            print(json.dumps(item,separators=(',',':')),file=p.stdin)
        p.stdin.close()
        out = p.stdout.read()
        if p.wait():
            raise RuntimeError('replay failed')
    return json.loads(out)


def update(root,now):
    folder = root/'raw/rain-replay'
    today = now.astimezone(TZ).date()
    for day in (today-DAY,today):
        p = folder/f'{day}.json'
        # The 48 h gauge feed still covers yesterday. Keep a complete run
        # if a later reading or the oldest part of the feed is unavailable.
        result = verify(root,day,now)
        if not result['issues']:
            continue
        if p.exists():
            old = json.loads(p.read_bytes())
            if old['issues'] > result['issues']:
                continue
            if old['gaps']['gauge'] > result['gaps']['gauge']:
                for key in ('gauge','gaugeDry'):
                    result['gaps'][key] = old['gaps'][key]
        write(p,result)
    table, gaps, timing = defaultdict(Counter), Counter(), Counter()
    dates, count = [],0
    for i in range(29,-1,-1):
        day = str(today-i*DAY)
        p = folder/f'{day}.json'
        if not p.exists():
            continue
        r = json.loads(p.read_bytes())
        dates.append(day)
        count += r['issues']
        gaps.update(r['gaps'])
        timing.update(r.get('timingCounts',{}))
        for key,stats in r['table'].items():
            table[key].update(stats)
    if not dates:
        print('No mature forecasts yet')
        return
    for s in table.values():
        for k in ('base','live','trial'):
            s[k] = round(s[k]/s['n'],6)
        total = s.pop('abs')
        s['maeWet'] = round(total/s['wet'],3) if s['wet'] else None
    write(root/'public/radar/skill.json',dict(first=dates[0],last=dates[-1],days=len(dates),
                                             issues=count,gaps=gaps,table=table,timing=timing))
    print('Radar verification',dates[-1],count,dict(gaps))


if __name__ == '__main__':
    update(Path(os.getenv('IMS_DATA','/srv/static/weather-data')),datetime.now(timezone.utc))
