import datetime as dt
from pathlib import Path
import sys
import io
import json
import runpy
import xml.etree.ElementTree as ET
from unittest.mock import patch
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'server'))
import agro
from local_history import daily, dew, midnight, read, radar_hour, write


class History(unittest.TestCase):
    def test_archive_failure_and_recent_fallback(self):
        station = {'מזהה תחנה':'a103h24','שם תחנה':'מזור','סוג תחנה':'יומי','lat':'32.05','lon':'34.92'}
        sites = {'features':[{'properties':station}]}
        row = {'מזהה תחנה':'a103h24','תאריך':'2025-01-01','שעות קור':'5'}
        with tempfile.TemporaryDirectory(prefix='rain-sync-') as tmp:
            root = Path(tmp)/'public/history'
            replies = [io.BytesIO(json.dumps(sites).encode()), OSError('offline'),
                       io.BytesIO(json.dumps({'rows':[row]}).encode())]
            with patch.object(agro,'fetch',side_effect=replies):
                agro.sync(tmp)
            self.assertEqual(agro.unpack(read(root/'agro-a103h24.json'))['2025-01-01']['cold'],5)
            csv = ','.join(row) + '\n' + ','.join(row.values()).replace('2025-01-01','2024-01-01')
            with patch.object(agro,'fetch',side_effect=[io.BytesIO(json.dumps(sites).encode()),io.BytesIO(csv.encode())]):
                agro.sync(tmp,full=True)
            self.assertEqual(len(agro.unpack(read(root/'agro-a103h24.json'))),2)

    def test_api_full_import(self):
        station = {'מזהה תחנה':'a103h24','שם תחנה':'מזור','סוג תחנה':'יומי','lat':'32.05','lon':'34.92'}
        def reply(obj):
            return io.BytesIO(json.dumps(obj).encode())
        def observation(sid,day):
            return {'מזהה תחנה':sid,'תאריך':day,'שעות קור':'4'}
        responses = [reply({'features':[{'properties':station}]}), OSError('CSV unavailable'),
                     agro.urllib.error.HTTPError('rows',503,'busy',{},None),
                     reply(dict(total=3, offset=0, rows=[observation('a103h24','2025-01-03'),
                                                        observation('xa103h24','2025-01-02')])),
                     reply(dict(total=3, offset=2, rows=[observation('a103h24','2025-01-01')]))]
        with tempfile.TemporaryDirectory(prefix='rain-pages-') as tmp, patch.object(agro,'PAGE_SIZE',2), \
                patch.object(agro,'fetch',side_effect=responses) as get, patch.object(agro.time,'sleep') as sleep:
            agro.sync(tmp,full=True)
            dest=Path(tmp)/'public/history'
            self.assertEqual(sorted(agro.unpack(read(dest/'agro-a103h24.json'))),['2025-01-01','2025-01-03'])
            self.assertTrue(read(dest/'agro-full.json')['complete'])
            self.assertEqual(get.call_args_list[2],get.call_args_list[3])
            self.assertIn('offset=2',get.call_args.args[0])
            self.assertIn('q=a103h24',get.call_args.args[0])
            sleep.assert_any_call(10)

    def test_archive_rejects_short_page(self):
        with patch.object(agro,'page',return_value=dict(offset=0, total=2, rows=[])):
            with self.assertRaises(ValueError):
                list(agro.archive_rows(['a103h24']))

    def test_partial_archive_retries_next_day(self):
        today = dt.datetime.now(agro.TZ).date()
        with tempfile.TemporaryDirectory(prefix='rain-retry-') as tmp:
            dest = Path(tmp)/'public/history'
            write(dest/'agro.json', [dict(last=str(today-dt.timedelta(days=1)))])
            write(dest/'agro-full.json', dict(attempt=str(today), complete=False))
            with patch.object(agro, 'fetch') as get:
                agro.sync(tmp)
                get.assert_not_called()
            write(dest/'agro-full.json', dict(attempt=str(today-dt.timedelta(days=1)), complete=False))
            with patch.object(agro,'fetch',side_effect=OSError('503')) as get:
                with self.assertRaises(OSError):
                    agro.sync(tmp)
                get.assert_called_once_with(agro.STATIONS)

    def test_seeded_daily(self):
        today = dt.datetime.now(agro.TZ).date()
        day = lambda n: str(today-dt.timedelta(days=n))
        station = {'מזהה תחנה':'a','שם תחנה':'מזור','סוג תחנה':'יומי','lat':'32','lon':''}
        obj = {'features':[{'properties':station}]}
        sites = agro.stations(obj)
        self.assertIsNone(sites['a']['lat'])
        row = lambda n: {'מזהה תחנה':'a','תאריך':day(n),'שעות קור':str(n)}
        with tempfile.TemporaryDirectory(prefix='rain-seed-') as tmp:
            dest = Path(tmp)/'public/history'
            write(dest/'agro-full.json', dict(complete=True))
            agro.ingest(dest,sites,[row(4)],today)
            with patch.object(agro,'write') as save:
                agro.ingest(dest,sites,[row(4)],today)
                save.assert_not_called()
            pages = [dict(offset=i,total=4,rows=[row(i+1),row(i+2)]) for i in range(3)]
            with patch.object(agro,'fetch',return_value=io.BytesIO(json.dumps(obj).encode())) as fetch, \
                    patch.object(agro,'PAGE_SIZE',2), patch.object(agro,'page',side_effect=pages) as page, \
                    patch.object(agro.time,'sleep'):
                agro.sync(tmp)
                agro.sync(tmp)
                fetch.assert_called_once_with(agro.STATIONS)
                self.assertEqual(page.call_count,3)
            series = agro.unpack(read(dest/'agro-a.json'))
            self.assertEqual(series,{day(n):{'cold':n} for n in range(1,5)})

    def test_daily_after_ims_failure(self):
        obs = runpy.run_path(str(Path(__file__).resolve().parents[1]/'server/ims-collect.py'))['obs']
        for hour,minute,calls in [(6,0,1),(6,20,0),(7,0,0),(22,1,1)]:
            with patch.dict(obs.__globals__, collect_ims=lambda: 1/0), patch.object(agro,'sync') as sync, \
                    patch.object(dt,'datetime') as clock:
                clock.now.return_value.hour = hour
                clock.now.return_value.minute = minute
                with self.assertRaises(ZeroDivisionError):
                    obs()
                self.assertEqual(sync.call_count,calls)

    def test_live_measurements(self):
        ims = runpy.run_path(str(Path(__file__).resolve().parents[1]/'server/ims-collect.py'))
        now = dt.datetime.now(ims['IST']).replace(minute=0, second=0, microsecond=0)
        xml = '<root>' + ''.join(
            f'<Observation><stn_num>54</stn_num><time_obs>{now-dt.timedelta(minutes=10*i)}</time_obs>'
            '<Rain>0</Rain><TD>22</TD><RH>60</RH><WS>2</WS><WSmax>5</WSmax></Observation>'
            for i in range(6)) + '</root>'
        with tempfile.TemporaryDirectory(prefix='rain-obs-') as tmp:
            with patch.dict(ims['_obs'].__globals__, DATA=tmp):
                ims['_obs'](ET.fromstring(xml))
            n = read(Path(tmp)/'public/recent/54.json')['now']
            self.assertEqual([n[k] for k in ('rh','wind','gust','r60','dew')],[60,7.2,18,0,13.9])

    def test_recent(self):
        ims = runpy.run_path(str(Path(__file__).resolve().parents[1]/'server/ims-collect.py'))
        obs = {'start':'2026-12-01T00','rain':list(range(100)), 'now':{'rh':48}}
        recent = ims['recent_obs'](obs)
        self.assertEqual((recent['start'],recent['rain'][0],len(recent['rain'])),('2026-12-02T04',28,72))
        self.assertEqual(recent['now'],obs['now'])
        self.assertEqual(len(obs['rain']),100)

    def test_clock_change(self):
        for day,n in [(dt.date(2026,3,27),23),(dt.date(2026,10,25),25),(dt.date(2026,12,21),24)]:
            obs = {'start':midnight(day).strftime('%Y-%m-%dT%H'), 'rain':[1]*n, 'temp':[-2]*n}
            row = lambda: daily(obs,None,day,day+dt.timedelta(days=1))[str(day)]
            self.assertEqual(row(), {'rain':n,'lo':-2,'hi':-2})
            obs['rain'][0] = None
            self.assertNotIn('rain', row())
            self.assertEqual(dew(20,100),20)
            self.assertIsNone(dew(20,0))

    def test_daily(self):
        p = {'מזהה תחנה':'a103h24','שם תחנה':'מזור','סוג תחנה':'יומי','lat':'32.05','lon':'34.92'}
        sites = agro.stations({'features':[{'properties':p}, {'properties':dict(p,lon='')}]})
        rec = {**p, 'תאריך':'2026-12-20','טמפרטורה מקסימום (°C)':'21.8','טמפרטורה מינמום (°C)':'1.9',
               'משקעים מצטברים (מ"מ)':'0','שעות קור':'8.5','לחות יחסית מינמום (%)':'-9999'}
        with tempfile.TemporaryDirectory(prefix='rain-agro-') as tmp:
            dest = Path(tmp)/'public/history'
            agro.ingest(dest, sites, [rec, {**rec,'תאריך':'2026-12-21'}],dt.date(2026,12,21))
            self.assertEqual(agro.unpack(read(dest/'agro-a103h24.json')),{'2026-12-20':{'lo':1.9,'hi':21.8,'rain':0,'cold':8.5}})
            box = dict(n=34,s=29,w=31,e=38)
            for h in range(24):
                self.assertFalse((dest/'radar.json').exists())
                radar_hour(tmp,dt.datetime(2026,12,20,h),[[[1]]]*12,box)
            self.assertEqual(read(dest/'radar.json'),{'2026-12-20':{'agro-a103h24':24}})


if __name__ == '__main__':
    unittest.main()
