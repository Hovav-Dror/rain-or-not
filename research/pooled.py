import io, contextlib, json, os
HERE = os.path.dirname(os.path.abspath(__file__))
g = {'__file__': os.path.join(HERE, 'stations.py')}
with contextlib.redirect_stdout(io.StringIO()):
    exec(open(os.path.join(HERE, 'stations.py'), encoding='utf-8').read(), g)
STATIONS, MODELS, CODE, THR = g['STATIONS'], g['MODELS'], g['CODE'], g['THR']
print('Gauge truth, all stations pooled: ECMWF vs each model on contested days (b = only ECMWF right, c = only other right)')
for L in (0, 1, 3, 5):
    var = 'precipitation' if L == 0 else f'precipitation_previous_day{L}'
    tot = {m: [0, 0] for m in MODELS if m != 'ecmwf_ifs025'}; maj = [0, 0]; ec = 0
    for sid in STATIONS:
        T = g['gauge'](sid); F = {m: g['load']('prev', sid, m, var) for m in MODELS}
        ms = [m for m in MODELS if len(F[m]) > 30]
        for d in T:
            if not all(d in F[m] for m in ms): continue
            tw = T[d] >= THR; w = {m: F[m][d] >= THR for m in ms}
            if not (0 < sum(w.values()) < len(ms)): continue
            for m in ms:
                if m == 'ecmwf_ifs025': continue
                if w['ecmwf_ifs025'] == tw and w[m] != tw: tot[m][0] += 1
                elif w[m] == tw and w['ecmwf_ifs025'] != tw: tot[m][1] += 1
            maj[0] += (sum(w.values()) * 2 > len(ms)) == tw; maj[1] += 1; ec += w['ecmwf_ifs025'] == tw
    print(f'  L{L}: ' + '  '.join(f'vs {CODE[m]} {b}:{c} p={g["sign_p"](b,c):.3f}' for m, (b, c) in tot.items() if b + c) + f'  | majority {maj[0]/maj[1]*100:.0f}% vs ECMWF {ec/maj[1]*100:.0f}% (n={maj[1]})')
rows = json.load(open(os.path.join(HERE, 'rows_0.5.json')))
for L in (0, 1, 3, 5):
    rr = [r for r in rows if r['L'] == L]; n = sum(r['n'] for r in rr)
    print(f'ERA5, 12 places, L{L}: majority {sum(r["maj"]*r["n"] for r in rr)/n*100:.0f}%  ECMWF {sum(r["acc"]["ECMWF"]*r["n"] for r in rr)/n*100:.0f}%')
