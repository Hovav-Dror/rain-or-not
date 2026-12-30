from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'server'))
from rain_archive import wind, record, scans

now = datetime(2026,12,30,3,10,tzinfo=timezone.utc)
def readings(dirs):
    return [(now-timedelta(minutes=10*i),dict(wind=7+i,wd=d,wd_std=10))
            for i,d in enumerate(dirs)]
a = readings([359,1,3])
assert wind(a, now)['turn'] == 2
assert wind(a, now)['change'] == 2
assert wind(a, now+timedelta(minutes=45))
assert not wind(a, now+timedelta(minutes=61))
assert not wind(a[:2], now)
assert not wind(a, now-timedelta(seconds=1))
assert not wind(readings([1,None,3]),now)
a[0][1]['wind']=0
assert not wind(a,now)
with tempfile.TemporaryDirectory(prefix='rain-replay-') as root:
    j = dict(issued='2026-12-30T03:10Z',time='2026-12-30T05:00')
    record(root,j)
    record(root,dict(j,issued='2026-12-30T03:15Z'))
    record(root,dict(j,time='2026-12-30T04:00'))
    assert list(scans(root,now-timedelta(hours=2),now)) == [(int(now.timestamp()-600),j)]
    record(root,dict(issued='2027-02-01T03:10Z',time='2027-02-01T05:00'))
    assert not list(scans(root,now-timedelta(hours=2),now))
print('Wind and archive checks passed')
