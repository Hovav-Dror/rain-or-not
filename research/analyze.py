"""Analyse the cached data: which models are right on contested days, per place and lead, and is it chance?"""
import json, os, glob, math, sys
from collections import defaultdict
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache')
exec(open(os.path.join(HERE, 'fetch.py'), encoding='utf-8').read().split('def url')[0])  # PLACES, MODELS, SEASONS, LEADS
CODE = {'ecmwf_ifs025': 'ECMWF', 'gfs_seamless': 'GFS', 'icon_seamless': 'ICON', 'gem_seamless': 'GEM', 'meteofrance_seamless': 'ARPEGE'}
THR = float(os.environ.get('THR', '0.5'))
ALL_LEADS = [0] + LEADS

def daily(json_, var):
    """{date: total over 00-24 local} only for days with all 24 hours present."""
    h = json_.get('hourly') or {}
    arr = h.get(var)
    if arr is None: return {}
    acc = defaultdict(list)
    for t, v in zip(h['time'], arr): acc[t[:10]].append(v)
    return {d: sum(vs) for d, vs in acc.items() if len(vs) == 24 and all(v is not None for v in vs)}

def load(kind, place, model):
    lat, lon = PLACES[place]; out = {}
    for s, _ in SEASONS:
        p = os.path.join(CACHE, f'{kind}_{lat:.4f}_{lon:.4f}_{model}_{s}.json')
        if os.path.exists(p): out.setdefault('parts', []).append(json.load(open(p)))
    return out.get('parts', [])

def binom_two_sided(b, c):
    """Exact sign test: P(|B - n/2| >= |b - n/2|) under p=0.5."""
    n = b + c
    if n == 0: return 1.0
    k = max(b, c)
    tail = sum(math.comb(n, i) for i in range(k, n + 1)) / 2 ** n
    return min(1.0, 2 * tail)

def site_clear(b, c):  # the criterion the site uses for a star
    return b + c >= 4 and b - c >= 2 * math.sqrt(b + c)

# ---------- assemble daily series ----------
truth, fc = {}, {}
for place in PLACES:
    t = {}
    for part in load('era5', place, 'era5_seamless'): t.update(daily(part, 'precipitation'))
    truth[place] = t
    for m in MODELS:
        for L in ALL_LEADS:
            var = 'precipitation' if L == 0 else f'precipitation_previous_day{L}'
            d = {}
            for part in load('prev', place, m): d.update(daily(part, var))
            fc[(place, m, L)] = d

rows = []          # one per place x lead
pooled = {L: defaultdict(lambda: [0, 0]) for L in ALL_LEADS}
bias = {L: defaultdict(lambda: [0, 0, 0]) for L in ALL_LEADS}   # forecast-wet, observed-wet, days
first = {L: defaultdict(int) for L in ALL_LEADS}
for place in PLACES:
    for L in ALL_LEADS:
        ms = [m for m in MODELS if len(fc[(place, m, L)]) > 30]
        days = sorted(d for d in truth[place] if all(d in fc[(place, m, L)] for m in ms))
        cont = []
        for d in days:
            tw = truth[place][d] >= THR
            w = {m: fc[(place, m, L)][d] >= THR for m in ms}
            for m in ms:
                bias[L][m][0] += w[m]; bias[L][m][1] += tw; bias[L][m][2] += 1
            if 0 < sum(w.values()) < len(ms): cont.append((d, tw, w))
        acc = {m: sum(w[m] == tw for _, tw, w in cont) for m in ms}
        for m in ms:
            pooled[L][m][0] += acc[m]; pooled[L][m][1] += len(cont)
        maj = sum((sum(w.values()) * 2 > len(ms)) == tw for _, tw, w in cont)
        rank = sorted(ms, key=lambda m: -acc[m])
        a, r = rank[0], rank[1]
        b = sum(w[a] == tw and w[r] != tw for _, tw, w in cont); c = sum(w[r] == tw and w[a] != tw for _, tw, w in cont)
        # leader vs every other model
        vs_all = []
        for x in rank[1:]:
            bb = sum(w[a] == tw and w[x] != tw for _, tw, w in cont); cc = sum(w[x] == tw and w[a] != tw for _, tw, w in cont)
            vs_all.append(binom_two_sided(bb, cc))
        first[L][a] += 1
        rows.append(dict(place=place, L=L, n=len(cont), days=len(days), wet=sum(truth[place][d] >= THR for d in days),
                         acc={CODE[m]: acc[m] / len(cont) if cont else None for m in ms}, maj=maj / len(cont) if cont else None,
                         best=CODE[a], second=CODE[r], b=b, c=c, p=binom_two_sided(b, c), clear=site_clear(b, c),
                         p_worst_other=max(vs_all) if vs_all else 1))

# ---------- Benjamini-Hochberg over all place x lead "leader vs runner-up" tests ----------
ps = sorted(((r['p'], i) for i, r in enumerate(rows)))
m = len(ps); bh = set()
for k, (p, i) in enumerate(ps, 1):
    if p <= 0.10 * k / m: bh = {j for _, j in ps[:k]}
for i, r in enumerate(rows): r['bh'] = i in bh

print(f'threshold {THR} mm, winters Feb 2024 – Nov 2026, truth ERA5\n')
print('place      lead days wet cont  ' + '  '.join(f'{c:>6}' for c in CODE.values()) + '   maj   best  vs-2nd     p   site★  BH')
for r in rows:
    accs = '  '.join(f'{r["acc"][c]*100:5.0f}%' if r['acc'].get(c) is not None else '     -' for c in CODE.values())
    print(f'{r["place"]:<10} L{r["L"]}  {r["days"]:4d} {r["wet"]:3d} {r["n"]:4d}  {accs}  {r["maj"]*100 if r["maj"] is not None else 0:4.0f}%  {r["best"]:>6}  {r["b"]:3d}:{r["c"]:<3d} {r["p"]:.3f}  {"★" if r["clear"] else " "}     {"*" if r["bh"] else ""}')
print('\nexpected "site★" by chance alone: about', round(0.05 * len(rows), 1), 'of', len(rows),
      '| site★ found:', sum(r['clear'] for r in rows), '| survive Benjamini-Hochberg (FDR 10%):', sum(r['bh'] for r in rows))

print('\nPooled over all 12 places (places are correlated, so treat as indicative):')
for L in ALL_LEADS:
    s = sorted(pooled[L].items(), key=lambda kv: -kv[1][0] / max(1, kv[1][1]))
    print(f'  L{L}: ' + '  '.join(f'{CODE[m]} {a/n*100:.0f}%' for m, (a, n) in s) + f'   (contested place-days: {s[0][1][1]})')
print('\nHow many of the 12 places each model leads:')
for L in ALL_LEADS:
    print(f'  L{L}: ' + ', '.join(f'{CODE[m]} {k}' for m, k in sorted(first[L].items(), key=lambda kv: -kv[1])))
print('\nBias: forecast wet days / observed wet days (1 = balanced; >1 predicts rain too often):')
for L in ALL_LEADS:
    print(f'  L{L}: ' + '  '.join(f'{CODE[m]} {fw/max(1,ow):.2f}' for m, (fw, ow, n) in bias[L].items()))
json.dump(rows, open(os.path.join(HERE, f'rows_{THR}.json'), 'w'), ensure_ascii=False, indent=1)
