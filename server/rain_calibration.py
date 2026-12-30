"""Regional calibration of complete five-model votes against hourly IMS rain.

Training, method selection and confirmation are chronological. Build small
pattern histograms before fitting so windows from one storm stay together.
"""
from datetime import timedelta
from collections import defaultdict

import numpy as np

DAY = timedelta(days=1)
DURATIONS = (1,3,6,12,24)
THRESHOLDS = (.1,.5,1,2,5)
BITS = 1 << np.arange(5)
PATTERNS = ((np.arange(32)[:,None] & BITS) > 0).astype(float)
COUNT = PATTERNS.sum(axis=1).astype(int)
RAW = COUNT/5


def periods(day, end):
    """Discard the buffer before selection and after selection for all leads."""
    delta = (end-day).days
    if not 1 <= delta <= 540:
        return None
    if delta <= 28:
        return 2
    if 35 <= delta <= 60:
        return 1
    if delta >= 67:
        return 0
    return None


def table(rows, start, hours, leads):
    # A repeated or skipped local clock hour cannot be scored as a 24-hour day.
    if hours != 24 or not rows:
        return
    sites = {sid:zone for sid,zone,*_ in rows}
    idx = {sid:i for i,sid in enumerate(sites)}
    area = np.asarray(list(sites.values()))
    data = np.full((len(leads),len(sites),24,6),np.nan)
    for sid,_,stamp,obs,cols in rows:
        h,rem = divmod(stamp-start,3600)
        if rem or not 0 <= h < 24:
            continue
        for j,col in enumerate(cols):
            if col is not None:
                data[j,idx[sid],h] = [obs]+col
    for width in DURATIONS:
        # Disjoint local windows starting at midnight. Missing values propagate.
        totals = data.reshape(len(leads),len(sites),24//width,width,6).sum(axis=3).round(5)
        for i,lead in enumerate(leads):
            for zone in ('north','center','south'):
                a = totals[i,area==zone].reshape(-1,6)
                a = a[np.isfinite(a).all(axis=1) & (a>=0).all(axis=1)]
                if not len(a):
                    continue
                for threshold in THRESHOLDS:
                    wet = a >= threshold
                    masks = wet[:,1:] @ BITS
                    bins = np.bincount(2*masks+wet[:,0],minlength=64).reshape(32,2)
                    yield (zone,lead,width,threshold),bins


def fit_weighted(hist):
    """Regularised logistic regression with one coefficient per model."""
    x = np.column_stack((np.ones(32),PATTERNS))
    count = hist.sum(axis=1)
    active = list(range(6))
    # Drop a negative predictor and refit. An additional wet vote should
    # never lower the weighted probability.
    while len(active)>1:
        a = x[:,active]
        b = np.zeros(len(active))
        penalty = np.diag([.01]+[1]*(len(active)-1))
        for _ in range(35):
            p = 1/(1+np.exp(-np.clip(a@b,-30,30)))
            step = np.linalg.solve((a.T*(count*p*(1-p)))@a+penalty,
                                   a.T@(count*p-hist[:,1])+penalty@b)
            b -= step
            if np.max(np.abs(step)) < 1e-7:
                break
        else:
            return None,None
        if b[1:].min() < 0:
            active.pop(1+int(b[1:].argmin()))
            continue
        if b[1:].sum() < .01:
            return None,None
        weights = np.zeros(5)
        weights[np.asarray(active[1:])-1] = b[1:]/b[1:].sum()
        return 1/(1+np.exp(-np.clip(a@b,-30,30))), weights
    return None,None


def brier(hist,p):
    return float((hist[:,0]@(p*p)+hist[:,1]@((1-p)**2))/hist.sum())


def fit(samples, width):
    totals = [sum((h for _,h in data),np.zeros((32,2))) for data in samples]
    train,tune,test = totals
    rainy = [sum(bool(h[:,1].sum()) for _,h in data) for data in samples]
    if rainy[0]<10 or rainy[1]<5 or rainy[2]<7 or min(h.sum() for h in totals)<max(100,2000/width):
        return None
    counts = np.bincount(COUNT,weights=train.sum(axis=1))
    wet = np.bincount(COUNT,weights=train[:,1])
    # Apply and evaluate exactly the rounded probabilities the client can use.
    supported = counts[COUNT]>=100
    freq = (wet+100*np.arange(6)/5)/(counts+100)
    vote = np.where(supported,freq[COUNT],RAW).round(2)
    weighted,weights = fit_weighted(train)
    method,p = 'frequency',vote
    if weighted is not None:
        weighted = np.where(supported,weighted,RAW).round(2)
        if brier(tune,weighted) < .98*brier(tune,vote):
            method,p = 'weighted',weighted
    # Choose without the final period. A failed confirmation disables the change.
    raw = brier(test,RAW)
    score = brier(test,p)
    enabled = bool(brier(tune,p)<.98*brier(tune,RAW) and score<.98*raw
                   and (method!='weighted' or score<brier(test,vote)))
    result = dict(method=method, enabled=enabled, raw=round(raw,6), score=round(score,6),
                  frequency=round(brier(test,vote),6),
                  weighted=None if weighted is None else round(brier(test,weighted),6),
                  n=int(test.sum()),wetDays=rainy[2],trainN=int(train.sum()),tuneN=int(tune.sum()),
                  trainFrom=str(samples[0][0][0]),trainTo=str(samples[0][-1][0]),
                  testFrom=str(samples[2][0][0]),testTo=str(samples[2][-1][0]))
    if weights is not None:
        result['weights']=weights.round(4).tolist()
    if enabled:
        result['pct']=[int(round(v*100)) if ok else None for v,ok in zip(p,supported)]
    return result


def calibrate(root,end,groups,load_day,midnight,leads):
    # Fit within one rainy/dry season type. The last 28 completed days are held out.
    hist = defaultdict(lambda:[[],[],[]])
    rainy = lambda d: d.month>=10 or d.month<=4
    for i in range(540,0,-1):
        day = end-i*DAY
        part = periods(day,end)
        if part is None or rainy(day)!=rainy(end):
            continue
        rows = load_day(root,day)
        if not rows:
            continue
        start = midnight(day)
        hours = (midnight(day+DAY)-start).total_seconds()/3600
        for key,bins in table(rows,int(start.timestamp()),hours,leads):
            hist[key][part].append((day,bins))
    for zone in ('north','center','south','all'):
        for lead in leads:
            g = groups.get(f'{zone}-{lead}')
            if g:
                g['fits'] = {}
    # Country-wide performance is an independent pooled reference.
    combined = defaultdict(lambda:[defaultdict(lambda:np.zeros((32,2))) for _ in range(3)])
    for (zone,lead,width,threshold),parts in hist.items():
        for i,part in enumerate(parts):
            for day,h in part:
                combined['all',lead,width,threshold][i][day] += h
    for key,parts in combined.items():
        hist[key]=[sorted(p.items()) for p in parts]
    for (zone,lead,width,threshold),parts in hist.items():
        g = groups.get(f'{zone}-{lead}')
        if not g:
            continue
        result=fit(parts,width)
        if result:
            g['fits'][f'{width}-{threshold}']=result
