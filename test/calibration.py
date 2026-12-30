from pathlib import Path
from datetime import date,timedelta
import sys
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
from rain_calibration import fit,table,periods,COUNT,RAW

end=date(2026,12,30)
assert [periods(end-timedelta(days=i),end) for i in (0,1,28,29,34,35,60,61,66,67,541)] == [None,2,2,None,None,1,1,None,None,0,None]
rows=[[1,'north',i*3600,.1,[[.1,0,.1,0,.1]]] for i in range(24)]
a=dict(table(rows,0,24,[1]))
assert a['north',1,1,.1][21,1]==24
assert a['north',1,3,.5][0,0]==8
assert a['north',1,24,2][21,1]==1
rows.pop(5)
b=dict(table(rows,0,24,[1]))
assert b['north',1,3,.1].sum()==7 and ('north',1,24,.1) not in b
assert not list(table(rows,0,23,[1]))
def samples(p):
    h=np.column_stack((100-p,p))
    return [[(end-timedelta(days=k-i),h) for i in range(15)] for k in (100,55,20)]
parts=samples(10+COUNT*10)
r=fit(parts,1)
assert r['enabled'] and r['method']=='frequency' and 52<=r['pct'][31]<=62
assert r['pct'][1]==r['pct'][16]
assert not fit([parts[0],parts[1],parts[2][:3]],1)
# Test contamination must never change the selected method or training coefficients.
p=np.where(np.arange(32)%2,85,5)
x=samples(p)
s=fit(x,1)
assert s['enabled'] and s['method']=='weighted' and s['weights'][0]>.9
x[2]=samples(100-p)[2]
q=fit(x,1)
assert q['method']==s['method'] and q['weights']==s['weights'] and not q['enabled'] and 'pct' not in q
assert not fit(samples(RAW*100),1)['enabled']
print('Chronological validation, missing hours, thresholds and weight selection passed')
