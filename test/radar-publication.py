"""Integration test of Python archive -> Node replay -> public JSON. Synthetic data only."""
import json
import sys
from datetime import datetime,timedelta,timezone
from pathlib import Path
import tempfile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
from rain_archive import record
from radar_skill import update

t = datetime(2026,12,29,21,50,tzinfo=timezone.utc)
def stamp(x):
    return (x+timedelta(hours=2)).strftime('%Y-%m-%dT%H:%M')
def frame(x,wet):
    return {'t':stamp(x),'d':[int(wet),441]}

with tempfile.TemporaryDirectory(prefix='weather-publication-') as folder:
    root=Path(folder)
    (root/'public').mkdir()
    (root/'raw').mkdir()
    (root/'public/stations.json').write_text('[{"id":54,"lat":32,"lon":35}]')
    (root/'raw/obs-recent.json').write_text(json.dumps({'54':{'2026-12-29T22':{str(i):{'r':0} for i in range(6)}}}))
    out=root/'public/radar/skill.json'
    for i in range(13):
        x=t+timedelta(minutes=i*5)
        record(root,dict(issued=x.strftime('%Y-%m-%dT%H:%MZ'),time=stamp(x),
                         grid=dict(n=32.2,s=31.8,w=34.8,e=35.2,nx=21,ny=21),
                         levels=[.2,1],step=5,past=[frame(x,i==0)],
                         fc=[frame(x+timedelta(minutes=k*5),k==1) for k in range(1,13)]))
    update(root,t+timedelta(minutes=59))
    assert not out.exists()
    update(root,t+timedelta(hours=1))
    j=json.loads(out.read_text())
    assert j['issues']==1 and j['gaps']['offered']==1
    assert j['gaps']['radarDry']==1 and j['gaps']['gaugeDry']==1
    assert j['timing']['stops']==1 and j['table']['all-60']['live']==0
    update(root,t+timedelta(hours=1))
    assert j==json.loads(out.read_text())
print('Radar publication and overnight replay passed')
