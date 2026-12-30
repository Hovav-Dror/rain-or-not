import sys
from pathlib import Path
from datetime import date,timedelta
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
import model_skill as m
d = date(2026,12,28)
def rows(root,day):
    if day!=d:return []
    return [[54,'center',0,0,[[0]*5]], [54,'center',3600,.2,[[.2,.2,.1,0,0]]],
            [54,'center',10800,0,[[0]*5]], [55,'north',3600,5,[[0]*5]]]
with patch.object(m,'load_day',rows):
    groups=m.summary(None,d+m.DAY)
    a=groups['all-1']
    assert (a['n'],a['wet'],a['starts'],a['stops'])==(4,2,1,0)
    assert a['scores'][5]['start']==1 and a['scores'][4]['start']==0
    assert a['scores'][5]['heavy']==[0,1,0]
    assert a['votes'][3]==[1,1] and a['votes'][0]==[1,3]
    assert groups['north-1-winter']['n']==1 and not a['check']['enabled']
series=[(d+i*m.DAY,[[50,200]]+[[0,0]]*5) for i in range(30)]
assert not m.calibration(series[:17],1)['enabled']
assert m.calibration(series,1)['enabled']
assert m.calibration(series,5)['n'] < m.calibration(series,1)['n']
assert (m.midnight(date(2026,3,28))-m.midnight(date(2026,3,27)))==timedelta(hours=23)
print('Daily model checks passed')
