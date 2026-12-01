# Which model is best in Israel? (one-off check, December 2026)

Question: are some weather models clearly better than others, overall or in particular regions?
Method: the same as the site's "מי מדויק?" tab. Daily rain totals, 0.5 mm threshold, Oct–Apr only,
winters since 4 Feb 2024 (the start of the Previous Runs data). Only **contested days** count: at least
one model said rain and at least one said dry. Two models are compared on the days only one of them got
right (a sign test).

Two independent "truths":
- **ERA5** at 12 places from Nahariya to Eilat (`fetch.py`, `analyze.py`).
- **Rain gauges**: Meteostat daily station data (UTC days) at 6 stations: Safed (Kenaan), Haifa,
  Bet Dagan, Ben Gurion airport, Beer Sheva, Eilat (`stations.py`, `pooled.py`). Jerusalem had no
  rainfall data for these winters. ERA5 is ECMWF's own reanalysis, so the gauges check that ECMWF's lead
  isn't an artefact of the truth source.

## Findings

1. **ECMWF is the best single model from the same day to 3 days ahead.** Gauge truth, all stations
   pooled, ECMWF beats every other model at leads 0, 1 and 3 days (sign tests p ≤ 0.03, except
   ARPEGE at 1 day, p = 0.09). It leads at 4–5 of the 6 stations and at 7–11 of the 12 ERA5 places.
   Contested-day accuracy 66–71% vs 59–62% for the next model.
2. **The majority vote is as good as ECMWF**, and at 5 days ahead (where no single model stands out)
   better against the gauges: 67% vs 60%. Against ERA5 the two are within 3 points of each other at every lead.
3. **No regional champion.** Per place, the site's ★ criterion fired in 7 of 48 place × lead cases,
   where chance alone gives about 2.4; none survive a Benjamini–Hochberg correction (FDR 10%).
   With a 2 mm threshold it fired once. There is no region where another model is clearly best.
4. **ICON and GEM predict rain on 20–35% fewer days than it rains** (ERA5 and gauges agree).
   ECMWF slightly over-predicts rain days on same-day forecasts (gauges: 1.18).

Caveats: about 2.3 winters; stations and places are spatially correlated, so pooled p-values are
optimistic; gauge days are UTC days; Eilat has too few rain days to say anything.

## Rerun

```bash
python3 research/fetch.py && python3 research/analyze.py          # ERA5, ~290 requests, cached in research/cache
THR=2 python3 research/analyze.py                                  # stricter rain threshold
mkdir -p research/stations && for s in 40153 40155 40179 40180 40190 40199; do curl -s -o research/stations/$s.csv.gz https://bulk.meteostat.net/v2/daily/$s.csv.gz; done
python3 research/stations.py && python3 research/pooled.py         # gauge truth
```

Outputs from the December 2026 run are in `output/`.
