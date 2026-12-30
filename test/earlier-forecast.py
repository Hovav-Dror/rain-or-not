"""Offline checks for the pre-hour IMS comparison. Run with python3 -B test/earlier-forecast.py."""
from datetime import datetime, timedelta
from pathlib import Path
import importlib.util
import json
import os
import tempfile
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('ims', Path(__file__).resolve().parents[1] / 'server/ims-collect.py')
ims = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ims)


def sample(day, rain):
    return {'time': [f'{day}T{h:02d}:00' for h in range(5)], 'rain': [rain] * 5, 'temp': [0] * 5}


day = '2026-12-30'
start = datetime.fromisoformat(day).replace(tzinfo=ims.JERUSALEM).timestamp()
hours = {}
forecast = sample(day, 1)
ims.remember_hours(hours, forecast, start - 60)
assert list(hours) == forecast['time'][:3]
ims.remember_hours(hours, sample(day, 0), start)
ims.remember_hours(hours, sample(day, 3), start - 120)
assert hours[day + 'T00:00']['rain'] == 1  # exactly at midnight was too late
assert hours[day + 'T01:00']['rain'] == 0
assert hours[day + 'T03:00']['temp'] == 0
assert 'chance' not in hours[day + 'T03:00']
assert day + 'T04:00' not in hours

for date, missing in [('2026-03-27', '02'), ('2026-10-25', '01')]:
    hours = {}
    midnight = datetime.fromisoformat(date).replace(tzinfo=ims.JERUSALEM)
    ims.remember_hours(hours, sample(date, 1), midnight.timestamp())
    assert date + 'T' + missing + ':00' not in hours

with tempfile.TemporaryDirectory(prefix='weather-earlier-') as folder:
    ims.DATA = folder
    tomorrow = (datetime.now(ims.JERUSALEM) + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    day = tomorrow.date().isoformat()
    before, after = tomorrow.timestamp() - 900, tomorrow.timestamp() + 60
    path = folder + '/archive/fc-test.json.gz'
    ims.save(path, {'places': {'1': sample(day, 2), '2': dict(sample(day, 3), captured=before)}}, gz=True)
    os.utime(path, (after, after))
    result = ims.recent_forecasts()
    assert day + 'T00:00' not in result['1']
    assert result['1'][day + 'T01:00']['at'] == after * 1000
    assert result['2'][day + 'T00:00']['at'] == before * 1000

    def fetch(url):
        if url == ims.PLACES_URL:
            return json.dumps({'data': {'locations': {'2': {'lid': 2, 'name': 'test', 'lat': 32, 'lon': 35}}}})
        rows = {str(h): {'forecast_time': f'{day} {h:02d}:00', 'rain': 4, 'temperature': 12,
                        'rain_chance': [90, 70, 0, None][h]} for h in range(4)}
        return json.dumps({'data': {day: {'hourly': rows}}})

    # The new run crosses midnight. Only its first forecast after midnight is eligible.
    with patch.object(ims, 'get', fetch), patch.object(ims.time, 'time', return_value=after), \
            patch.object(ims.time, 'sleep'), patch.object(ims, 'leads'):
        ims.fc()
    published = ims.load(folder + '/public/fc/2.json', {})['earlier']
    assert published[day + 'T00:00']['rain'] == 3
    assert published[day + 'T01:00']['rain'] == 4
    assert published[day + 'T01:00']['at'] == after * 1000
    assert 'chance' not in published[day + 'T00:00']
    assert published[day + 'T01:00']['chance'] == 70
    assert published[day + 'T02:00']['chance'] == 0
    assert published[day + 'T03:00']['chance'] is None
    assert ims.recent_forecasts()['2'][day + 'T01:00']['chance'] == 70

print('Earlier forecasts, archive timing, midnight and daylight saving checks passed')
