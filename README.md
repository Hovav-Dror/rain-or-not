# תחזית מזג אוויר — Weather model comparison

Compare 5 global weather models (ECMWF, GFS, ICON, GEM, ARPEGE) for your activity window in Israel,
check **in hindsight** which model was right and how early, and measure **who is most accurate when the models disagree**.

Static site. Forecast models come from [Open-Meteo](https://open-meteo.com/). Scheduled collectors publish static files for radar, station observations and local history.

## Features

**תחזית (Forecast)**
- A shared link with coordinates takes priority over the saved home or last place.
  With no place set, the site requests the current location and opens town search.
  A denied or failed first fix leaves the picker open until a place is chosen.
- If today's radar is missing or too old, the forecast offers a radar-only retry.
  It also retries automatically while visible and when the connection returns.
- Day buttons keep temperatures and the share of available ensemble members reaching
  the selected cumulative rain threshold (default 0.5 mm). This share is uncalibrated.
  The separate count in the explanation uses the main forecasts. For example, 36% of
  members can reach the threshold while none of five main forecasts do. Those five
  may still predict small amounts. Bar colours represent hourly intensity in mm/h.
- Today keeps the rest of the day visible alongside the near-term outlook. The
  overview can show radar, a daily rain strip, temperature, feels-like or gusts.
  Expand the card for measurements, hourly details and model comparisons.
- Today's high and low combine available hourly station readings, the latest
  station reading and model medians for missing and future hours. The range
  below the summary starts now and ends at midnight. The current row and the
  first temperature bar use the same station values as “now”, with a separate
  model fallback for each metric. Saved forecasts retain the model values.
- On dry days, tap טמפרטורה, מורגש or משבי רוח to switch between available
  series. The chart shows 12 hours starting with the current hour. The peak
  belongs to that window and can fall tomorrow, even though the daily range
  and rain totals still end at midnight.
- Radar leads start at the scan time. A dry headline requires a fresh scan (up to
  20 minutes old), continuous five-minute coverage and no qualifying signal.
  A scan at 10:40 covers through 11:40 even when the page is read at 10:52.
  Any overlapping hourly indication keeps its own source and clock interval.
  The second hour has a separate caption and cannot supply the first hour's rain type.
- Station details include current temperature, recent rain and a warning
  when most models had rain in the last two hours and the gauge stayed dry, or the reverse
- Today also has the next hour from the IMS rain radar (where it is collected): when rain arrives or stops, which way
  the clouds move, and 5-minute bars from half an hour ago to an hour ahead (`server/radar-collect.py`). Each step ahead
  uses the share of wet cells within a growing radius (base 2.5 km + 0.15 km a minute) to estimate rain probability.
  Changes in local radar direction can increase the growth rate by up to 50% for the first hour. As uncertainty grows,
  the intensity estimate blends the point value with the mean rate in wet cells. When the point is dry, those cells
  supply the intensity if it rains. The bars fade as probability drops, and the estimated timing horizon varies from 15 to 45 minutes after the scan. Caveats under it come from the data: what the
  forecast of half an hour ago said for now here, how the forecasts did over the country in the last hour, scattered
  showers, rain on its way growing or dying out, and the radar against the nearest gauge (rain that may evaporate, or rain it misses).
  After the hour, four 15-minute bars (+75..+120) and a sentence for the second hour: from the radar's own extrapolation
  while the two-hour forecasts did well in the last hour (FSS of the 120-minute forecast above 0.5 + wet/2, at least 6
  checks; in the first days of the log it never did, and the 90/120-minute extrapolation lost to persistence) and the rain here is wide and steady; otherwise from the pooled ensemble members' chance for that clock hour.
  When the radar's second hour and the models differ by 40 points or more, the sentence says what the models expect.
  The map's radar view gets the second hour on the same condition, fades the rain the further ahead it is, draws a
  dashed circle of the forecast's position error around the chosen place, and an arrow of the rain's motion on the national map.
  The local view uses Leaflet 1.9.4 (bundled in js/ and css/) and OpenStreetMap tiles, centered on the forecast
  location. The browser requests tiles for the visible area directly from tile.openstreetmap.org. Each radar
  pixel represents the original ~2.5 km cell, even at street zoom.
- The radar and hourly rain bars share one mm/h legend. Colour and height show intensity. Tap, drag, hover or use the
  arrow keys to see the time, rate or hourly total, and forecast chance. Past hours use gauge readings where available.
- In “שעות קודמות”, each station reading can be compared with a forecast saved up to three hours before the hour
  began. This device keeps the latest site snapshot for each place and hour (up to 120 entries, filtered to 28 hours
  on the next load), including median temperature, feels-like temperature, median rain and hourly rain chance.
  Otherwise the town's IMS forecast supplies rain, temperature and rain chance where available. The icon describes
  the station reading. The percentage is from the saved forecast. A dash means the probability is unavailable.
  The time next to the source indicates when the forecast was saved.
  A model estimate marked ≈ never counts as an observation. Radar projections are separate from this comparison.
- A line under the sentence when the IMS forecast has clearly more rain than the models in some hours
- Hour by hour, in the expandable table, from all ensemble members pooled: chance it isn't dry (>=0.1 mm), typical rain
  (median of the wet members), peak (their 90th percentile), temperature and feels-like
- Day chips for the coming week with an icon, the chance of rain and the high and low
- A weather icon per hour: rain from the chance and typical amount in that row, sky from cloud cover, moon at night, bolt for thunder
- Google Weather column (chance and mm per hour) where the server collects it; IMS and Google come first under "למה?"
- One square per model per hour is under "למה?"
- Everything else (model cards, ensembles, IMS forecast, gauge, the full numbers table) folds under "למה?"
- "שעות משלי": multiple activity windows (date + hours), shareable as ?w=
- Verdict from model agreement (e.g. "3 of 5 models predict rain")
- Ensemble probability (ECMWF ENS, GEFS, ICON EPS — % of members with rain in the window)
- Temperature / gusts context, full-day strip to see if shifting the activity helps
- ★ marks the model that was most accurate at this location (after running the stats tab),
  plus historical calibration: "when 3/5 predicted rain here, it rained X% of the time"
- Optional extra models (UKMO, JMA, ECMWF AIFS), configurable rain threshold, shareable URL
- "Driest stretch": when it rains in the window, the same-length hours that day with the fewest wet models, one tap to move there
- ▲▼ per model against the forecast this browser saw 3–30 hours earlier (kept in localStorage, no extra requests)
- Watch a window: a notification when its verdict level changes (dry … wet). Checked on every visit by the service
  worker, and in the background via Periodic Background Sync where available (installed app, Chrome/Android).
  There is no push server, so iPhone gets the change only when the app is opened.

**דיוק → יום מסוים (Hindcast)** — pick a past date & hours:
- What each model predicted 0–7 days before (Open-Meteo Previous Runs API) vs. what actually fell
- "Who was right, and from when": the earliest lead from which each model stayed correct
- Matrix with ✓/≈/✗ per lead, evolution chart, hourly detail per run; IMS and Google columns first
- Judging (setting `scoreMode`): 3-hour blocks by default (rain level per block: same = 1, one off = ½, else 0; blocks dry in both left out;
  best of the forecast as is or shifted an hour either way; ✓ from 75%, ≈ from 50%), or every hour, or the colour of the window total, or the old threshold yes/no
- Truth from ERA5 / ERA5-Land / IFS analysis, or enter a measured amount manually

**דיוק → לאורך זמן (Statistics)** — over 30 days … 1 year, or the last rainy season, optionally for specific hours:
- **Contested days** only (≥1 model wet and ≥1 dry) — who was right when they disagreed, incl. "majority vote"
- Agreement histogram + calibration: when k of 5 models predict rain, how often did it rain
- Accuracy vs lead time (contested accuracy, CSI, POD, FAR, MAE), full metrics table, pairwise agreement matrix
- List of contested days → click to open that day in the hindcast tab
- IMS and Google forecasts as separate rows, first (from `ims/fc/leads/` and `ims/google/leads/`), scored on the same days; they do not change which days are contested, the vote or the ★
- "ציון" column: the mean score by the judging method chosen in the hindcast tab, over non-trivial days
- Hindcast without any measurement yet (no gauge, ERA5 not out): no ✓/✗ and no ranking; the model median is only mentioned

## Run
Open `index.html` in a browser, or serve the folder (`python3 -m http.server`).
`./build.sh` produces a single self-contained `dist/rain-or-not.html`.

Deployed to GitHub Pages by `.github/workflows/pages.yml` on every push to `main` (it also adds `?v=<commit>` to the JS/CSS links and writes `version.json`, which the open page checks whenever it returns to the screen, so an installed app picks up a new deploy without being closed). Any static host works too.

## IMS data (numbersguys.com only)
`server/ims-collect.py` runs from cron on the server (installed by `tools/deploy.sh` into `~/weather-ims`) and writes to
`/srv/static/weather-data/public`, which each release links as `ims/`:
- `obs` (every 20 min): IMS rain gauges from the open 10-minute feed, kept as hourly totals per station; earlier hours (from Sep 2025) come from the IMS API backfill.
  The hindcast and stats tabs use the nearest gauge within 15 km as "actual" when the window is complete, else ERA5.
  An hour with only some of its six 10-minute values counts as wet (with the total so far) once rain fell in it,
  and as dry only with at least five; each station file also has `now` (the latest reading and the last hour's rain).
- `fc` (every 3 h): the IMS hourly forecast per town (the feed behind ims.gov.il city pages), shown beside the models
  but not counted in the vote; every run is archived in `weather-data/archive/`, and each fc run then rebuilds
  `public/fc/leads/<lid>.json` (each day's IMS forecast as it stood 1–7 days before), which the stats tab scores.
  `python3 ims-collect.py leads` rebuilds it by hand.
  The `fc` run also includes recent pre-hour forecasts in each town file's `earlier` field. It records the capture
  time per town. For older runs, the completed archive file's modification time bounds availability conservatively.

- `google-collect.py` (every 3 h): Google Weather hourly forecast (48 h) for the places in `server/google-places.json`, into
  `public/google/`. Key in `~/.google-weather-key` (chmod 600) or `$GOOGLE_WEATHER_KEY`, sent as a header. Two requests
  per place per run: three places hourly are about 4,500 a month, every 3 hours about 1,500 (free tier: 10,000). With `"archive": true` every run is kept and `public/google/leads/` is built for
  scoring (off by default until the Maps Platform terms are checked for keeping forecasts).

- `warn` (with every `obs` run): IMS warnings still in force, and each IMS town's warning region, into `public/warn.json`.
  The forecast tab shows the warnings for the region of the nearest IMS town (within 15 km) that overlap each window.

- `grid-collect.py` (every 3 h): a 0.25° rain grid over Israel for each of the five models (one multi-point
  Open-Meteo request per model, ~765 calls a run) into `public/grid/`, for the map tab, from 48 hours ago to 7 days ahead.

- `radar-collect.py` (every 5 min): the IMS rain radar (the frames behind ims.gov.il's radar page, one every 5 minutes)
  decoded to a ~2.5 km grid, the motion of the rain from the last 25 minutes (block matching), and the newest frame moved
  along it an hour ahead, into `public/radar/now.json`. The today card shows the next hour at the chosen place, and
  the map tab has a "מכ״ם" view (the last hour, then the extrapolation). Decoded frames stay in `raw/radar/` for 6 hours.
  The IMS terms require a visible credit and saying IMS isn't responsible for our processing; both views say so.
  The optional `stability` grid measures the length of the mean unit direction vector over two and four consecutive
  15-minute intervals. Each heading uses nearby radar matches within roughly 60 km, weighted by distance and match
  quality. Slow, sparse or conflicting matches can leave a heading unknown. The client weights the 30-minute score
  twice as much as the 60-minute score. Below 95% consistency each percentage point adds 3% to radius growth,
  capped at 50%. With only 30 minutes of evidence the adjustment is halved. Missing recent evidence keeps the
  original forecast. These are provisional settings. Verification logs score the underlying advection grids.
  Cron: `*/5 * * * * cd $HOME/weather-ims && python3 radar-collect.py >> radar.log 2>&1`
  Verification: each run keeps the 10/20/30/45/60/90/120-minute leads of its forecast (`raw/radar-fc/`, 3 hours) and scores the
  forecasts made that long before the newest frame against it, over central and southern Israel with the coast, beside
  persistence (the old frame as the forecast). One line per frame with rain goes to `public/radar/verify/<month>.jsonl`
  (hit/miss/false-alarm counts and Fractions Skill Score sums at ~12 and ~26 km, at 0.2 and 1 mm/h).
  `python3 radar-collect.py report [days]` prints the scores by lead, split into scattered and widespread rain.
  The extrapolation runs two hours; now.json has the first every 5 minutes (`fc`) and the second every 15 (`fc2`).
  now.json also carries `hind` (the forecast made 30 minutes ago for the newest frame) and `skill` (FSS of the
  30-, 45-, 60- and 120-minute forecasts over the last hour, with the usual bar of 0.5 + wet/2), for the caveats.
  The `obs` run also writes `public/grid/gauges.json` (the last 48 hours at every gauge), drawn over past hours on the map.
  The map runs hour by hour from the past into the forecast, coloured by mm per hour like the forecast tab
  (a total in mm is a second mode).

Crontab lines: `*/20 * * * * cd $HOME/weather-ims && python3 ims-collect.py obs >> obs.log 2>&1` and
`17 */3 * * * cd $HOME/weather-ims && python3 ims-collect.py fc >> fc.log 2>&1` and
`40 */3 * * * cd $HOME/weather-ims && python3 grid-collect.py >> grid.log 2>&1` and
`25 */3 * * * cd $HOME/weather-ims && python3 google-collect.py >> google.log 2>&1` (once the key is in place).
Gauge history before the live feed comes from the IMS API (`api.ims.gov.il`, token in `~/.ims-token`, which
`tools/deploy.sh` copies to the server). The API often answers with an error page and is retried, so a long range takes
hours: run it on a local machine and send only the result to the server:
`IMS_DATA=../ims-backfill python3 server/ims-collect.py backfill 2025-09-01`, then
`rsync -a ../ims-backfill/public/obs/ personal-server:weather-ims/backfill/public/obs/` and on the server
`cd ~/weather-ims && python3 ims-collect.py import backfill` (seconds; fills only empty hours, so live values stay).
A rerun skips months that are already nearly full, so it only fetches what failed. For a short gap on the server,
`python3 ims-collect.py backfill 2026-12-01` there is enough.
The API's times are always winter time (UTC+2), even when they end in `+03:00`, so the import ignores the suffix.
Runs before Dec 2026 trusted it and put summer-time hours one hour early. To correct such data, run `backfill --replace`
for the summer months (`2025-09-01 2025-10-31` and `2026-03-01 2026-10-31`), then `import backfill --replace` on the server.
GitHub Pages has no `ims/`, so it shows Open-Meteo only.
Data: Israel Meteorological Service, credited on the site as their terms require.

## Credit
Inspired by [Nir Kalkstein's site](https://rain-time-israel.base44.app/plan).

## Caveats
- "Actual" rain is an IMS gauge when one is within 15 km with complete data (from Sep 2025), otherwise ERA5 reanalysis
  (~9–25 km grid, ~5-day delay); local showers can be missed.
  IFS analysis is sharper but may favour ECMWF.
- "N days before" = the run available 24·N hours before each hour in the window.
- Previous-runs data starts around early 2024; some models (ARPEGE) have shorter range.
- Open-Meteo free tier is for non-commercial use (~10k calls/day).

## Automatic rain verification

The collector server uses Python 3 with NumPy and Node 20. Install the three
entries from `server/skill.cron` once alongside the existing jobs, with the same account
and local timezone. The replay uses the active site's `js/core.js` via `WEATHER_CORE`.
All three jobs honour `IMS_DATA`. The live site works without either report.

- At 04:12, `model_skill.py` refreshes the three most recent complete calendar days
  from Open-Meteo Previous Runs. Use `--days 7` to seed a week or `--offline` to
  regenerate the report without network access. It stores matched station hours in
  `raw/model-checks/` and publishes up to 90 days in `public/model-skill.json`.
  The five live models (including 9 km IFS) must all report a value for the same
  hour at the same lead (24, 48, 72 or 120 hours). UTC ending hours are matched
  to UTC hour starts and grouped by Jerusalem date. Missing hours break runs.
  Gauge totals inherit the hourly collector's partial-coverage rules. Scores include
  CSI at 0.1, 1 and 5 mm, absolute error and exact starts/stops at 0.1 mm. Groups
  cover the country, latitude bands split at 31.5 and 32.5, and meteorological seasons.
  Each station hour is one comparison. Nearby hours and gauges are correlated.
- The daily report also fits a separate calibration over up to 540 days of matching
  season (October–April or May–September). Keep `rain_calibration.py` alongside
  `model_skill.py`. Use the latter's `collect(root, start, end)` to seed earlier
  dates in small batches, then run `--offline`. The initial training archive covers
  December 2025 through March 2026. Each comparison uses all five forecasts and
  gauge readings for a complete local window of 1, 3, 6, 12 or 24 hours. Windows
  start at midnight and repeat without overlap. Clock-change days are excluded.
  The accumulated thresholds are 0.1, 0.5, 1, 2 and 5 mm.
- Train on days 67–540 before publication, select on days 35–60 and confirm on
  days 1–28. Leave six days between sets for forecast lead time. Require 10, 5 and
  7 wet days respectively and at least 2,000 station hours (100 windows minimum)
  in each set. Smooth observed frequencies with 100 pseudo-observations at the
  original vote fraction. A vote count needs 100 training windows. Select a
  nonnegative logistic model only if it beats frequency calibration by over 2%
  on the selection set and require it to beat frequency again on confirmation.
  Either choice must reduce Brier score by over 2% against the raw vote on both
  later sets. The final period serves as an activation check.
- The regional estimate appears under the forecast explanation within three hours
  of a verified lead. Only the hourly 0.1 mm fallback uses it when fewer than 20
  ensemble members are available. Reports over three days old and incomplete or
  custom model sets are skipped. Multi-hour comparisons combine separate hourly
  forecasts at equal lead, so they are indicative only. Daily and ensemble
  percentages stay unchanged.
- At 00:09, 06:09, 12:09 and 18:09, `ensemble_archive.py` privately saves eight
  days of member precipitation at gauge locations in `raw/ensemble-runs/`.
  Each snapshot records availability times and missing products. The collector
  skips an existing hour and stops below 1 GiB free.
- Each radar run keeps the first issue per scan privately in `raw/rain-replay/frames.db`
  for up to 30 days or 512 MiB of compressed records. New writes stop below 1 GiB free.
  A scan includes the winds available at issue. Three consecutive ten-minute readings
  at 5 km/h or above are required. Within 15 km a change of 30 degrees or 10 km/h,
  or direction dispersion of 30 degrees, flags timing uncertainty. Readings 30–60
  minutes old need corroborating radar changes. Older readings are ignored.
- Timing is provisional. Scattered, rapidly changing or poorly predicted rain and
  variable motion shorten the timing horizon to 15 minutes and limit the gap search
  to the first 30 minutes. Broad steady rain with sufficient recent verification
  can extend timing to 45 minutes. The default is 30. Surface wind does not steer radar.
- At 01:12, 07:12, 13:12 and 19:12, `radar_skill.py` replays today and yesterday at
  gauge sites with `radar_skill.js`. It waits one hour per scan, skips elapsed
  forecast steps and compares the original radius, directional adjustment and a
  wider experimental wind adjustment on identical observed cells. The report
  `public/radar/skill.json` contains 30-day Brier scores, intensity errors on wet
  cells, timing counts and simulated departure outcomes. Each source must cover
  the full proposed gap. The gauge comparison requires ten-minute alignment.
  No user journeys or locations are collected.

## Tests
Run `python3 -B test/rain-archive.py`, `python3 -B test/model-skill.py`,
`python3 -B test/calibration.py`, `python3 -B test/ensemble-archive.py`,
`python3 -B test/radar-publication.py`, `node test/rain-skill.test.js`,
`node test/forecast-calibration.test.js` and `node test/skill-panel.test.js` for the offline verification checks.
`node test/first-visit.test.js` exercises startup, location permissions, town selection and radar recovery offline in Node.
`node test/run.js <outdir>` drives the app in headless Chromium against mocked Open-Meteo responses (`test/mock.js`) and saves screenshots.
`node test/hours.test.js` checks the hour conventions without a browser: rain is the total of the hour ending at its time stamp (Open-Meteo, IMS gauges), temperature is read at its time stamp.
`python3 test/radar-stability.py` and `node test/radar-stability.test.js` check radar direction, forecast spread and missing history.

`node test/rain-bars.test.js` checks the legend, rain levels, tap, hover and keyboard interaction, and fallback without radar using Playwright. Set `CHANNEL=chrome` to use installed Chrome.

### Mobile forecast checks

With Playwright and Chrome installed, run the following from the repository root.

```sh
export CHANNEL=chrome
node test/forecast-mobile.test.js
node test/radar-window.test.js
./build.sh
FORECAST_HTML="$PWD/dist/rain-or-not.html" node test/forecast-mobile.test.js
WEATHER_TEST_URL="file://$PWD/dist/rain-or-not.html" node test/radar-window.test.js
```

The tests use controlled inputs at 320, 360 and 390 CSS pixels. The 10:52 case
uses a synthetic hourly signal and later ensemble drizzle. The original phone
inputs were unavailable. Set WEATHER_TEST_URL to the published Weather URL to
exercise the deployed interface with the same fixtures. Check live data separately.

## Local history and the next hour

The existing obs job writes a 72-hour file per station in `public/recent/`. The
forecast requests it first, with the full observation file as fallback. The radar
request starts before the model requests. A low-risk interval requires at least
15 minutes of consecutive estimates below 25%, with a radar frame no older than
20 minutes. The estimates come from the existing spatial heuristic, not a
calibrated forecast. No extra location is stored when skipping a GPS fix.

The same job builds daily files in `public/history/` after 01:00 Israel time.
It checks the [OVER archive](https://www.over.org.il/api) for the Ministry of
Agriculture's daily series at 06, 10, 14, 18 and 22 local time until yesterday
appears. A fresh installation tries the full CSV once a day until seeded.
For a low-storage host, seed locally and transfer only the generated
`agro*.json` files, including the completion marker in `public/history/`.
After seeding the job fetches the most recent 500 rows, with at most ten
extra pages to catch up after an outage. Overlap accounts for unstable order
within a date. Larger gaps require an explicit rebuild. Each station stores
one field list and dated values as day offsets, preserving nulls and gaps.
Only changed series are rewritten. Stations missing coordinates are available
by name and excluded from proximity ranking. To rebuild
from the local IMS archive and refresh all available agricultural dates, run
`python3 ims-collect.py history` from the server directory with the same IMS_DATA
as the obs job. If the CSV fails, this explicit rebuild reads the public rows API
one station at a time in pages of 500 sorted by observation date, with a 2.5-second
pause between requests. The scheduled job stays limited to the recent page on CSV
failure. Both modes need network access to OVER. Neither the ten-minute
agricultural feed nor model estimates supply daily observations. A standalone
copy needs the same origin's ims/ data directory for station features.

IMS day boundaries use Asia/Jerusalem. Archived extrema use hourly samples.
New complete days can use ten-minute highs and lows, relative humidity,
wind, gusts and calculated dew point. Rain follows the hourly collector's
coverage rules. The history view never interpolates missing days.

The full-day stats view separately compares daily model totals to a nearby
agricultural station on common days. The radar job integrates twelve five-minute
rates at each station on the hour. Only complete 24-hour days enter its separate
comparison. It retains three days of hourly integrals and 90 complete daily
totals. No score changes the live forecast. Daily reports cannot test sub-hour
timing. Run `python3 -B test/history.py`, `node test/history.test.js` and
`node test/location.test.js` for the offline checks.
