from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
from ensemble_archive import parse

s = dict(id=12,lat=32,lon=35)
h = dict(time=['2026-12-30T%02d:00'%i for i in range(24)],precipitation=[0]*24)
for i in range(4):
    h[f'precipitation_member{i+1:02d}']=[None,2]*12
h['precipitation_probability']=[100]*24
r = dict(hourly=h,latitude=32,longitude=35)
p = parse(r,[s],'gfs025')
assert len(p['members'])==5 and p['values']['12'][1][0] is None
for wrong in (dict(r,latitude=30),dict(r,utc_offset_seconds=3600),
              dict(r,hourly=dict(h,precipitation=[0]))):
    try: parse(wrong,[s],'gfs025')
    except ValueError: pass
    else: raise AssertionError('Malformed response accepted')
print('Ensemble archive checks passed')
