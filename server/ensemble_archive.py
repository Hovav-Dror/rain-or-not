"""Capture the same three ensemble products used in the forecast tab at IMS gauges."""
from datetime import datetime, timezone
import gzip
import json
import os
from pathlib import Path
import re
import shutil
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from rain_archive import stations

MODELS = ('ecmwf_ifs025', 'gfs025', 'icon_seamless')
UTC = timezone.utc


def parse(data, sites, model):
    if isinstance(data, dict):
        data = [data]
    if len(data) != len(sites):
        raise ValueError('missing ensemble location')
    pattern = re.compile(r'precipitation(?:_member\d+)?(?:_'+re.escape(model)+r')?')
    out = {}
    for site,item in zip(sites,data):
        if abs(item['latitude']-site['lat']) > .4 or abs(item['longitude']-site['lon']) > .4:
            raise ValueError('ensemble location mismatch')
        h = item['hourly']
        keys = sorted(k for k in h if pattern.fullmatch(k))
        stamps = h['time']
        if len(keys) < 5 or len(stamps) < 24 or item.get('utc_offset_seconds',0) != 0:
            raise ValueError('incomplete ensemble response')
        if not out:
            out = dict(time=stamps, members=keys, values={})
        if stamps != out['time'] or keys != out['members']:
            raise ValueError('inconsistent ensemble fields')
        if any(len(h[k]) != len(stamps) for k in keys):
            raise ValueError('truncated member')
        out['values'][str(site['id'])] = [h[k] for k in keys]
    return out


def capture(root):
    folder = root/'raw/ensemble-runs'
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    if shutil.disk_usage(folder).free < 1024**3:
        raise OSError('less than 1 GiB free')
    sites = stations(root)
    stamp = datetime.now(UTC)
    dest = folder/stamp.strftime('%Y%m%dT%HZ.json.gz')
    if dest.exists():
        return
    batch = dict(started=stamp.isoformat(), sites=[[s['id'],s['lat'],s['lon']] for s in sites],
                 products={})
    failures = []
    for model in MODELS:
        params = dict(latitude=','.join(str(s['lat']) for s in sites),
                      longitude=','.join(str(s['lon']) for s in sites),
                      models=model,hourly='precipitation',timezone='GMT',forecast_days=8)
        req = Request('https://ensemble-api.open-meteo.com/v1/ensemble?'+urlencode(params),
                      headers={'User-Agent':'weather-compare/1.0','Accept-Encoding':'gzip'})
        product = None
        for attempt in range(2):
            try:
                with urlopen(req,timeout=90) as response:
                    body = gzip.GzipFile(fileobj=response) if response.headers.get('Content-Encoding')=='gzip' else response
                    product = parse(json.load(body),sites,model)
                break
            except HTTPError as exc:
                reason = exc.read(512).decode(errors='replace')
                print(model,exc.code,reason,flush=True)
                if attempt or exc.code not in (429,502,503,504) or 'hourly' in reason.lower() or 'daily' in reason.lower():
                    break
                time.sleep(65)
            except (URLError,TimeoutError,ValueError,OSError) as exc:
                print(model,str(exc),flush=True)
                if not attempt:
                    time.sleep(15)
        if product is None:
            failures.append(model)
            continue
        product['received'] = datetime.now(UTC).isoformat()
        batch['products'][model] = product
        print(model,len(product['members']),len(product['values']),flush=True)
        if model != MODELS[-1]:
            time.sleep(22)
    # Use availability of the last response, never model run time, for lead times.
    if not batch['products']:
        raise RuntimeError('No ensembles available')
    batch['missing'] = failures
    batch['captured'] = datetime.now(UTC).isoformat()
    tmp = dest.with_suffix('.part')
    with gzip.open(tmp,'wt',compresslevel=4) as f:
        json.dump(batch,f,allow_nan=False,separators=(',',':'))
    tmp.replace(dest)
    print(dest.name,dest.stat().st_size)
    if failures:
        raise RuntimeError('Archived incomplete ensemble batch: '+','.join(failures))


if __name__ == '__main__':
    capture(Path(os.getenv('IMS_DATA','/srv/static/weather-data')))
