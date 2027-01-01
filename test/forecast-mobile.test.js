// Offline phone scenarios. CHANNEL=chrome node test/forecast-mobile.test.js [screenshot directory]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const target = process.env.FORECAST_HTML || path.resolve(__dirname, '../index.html');

async function check(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
  await page.clock.setFixedTime(new Date('2026-12-24T06:00:00Z'));
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const R = window.R;
    Object.defineProperty(navigator, 'geolocation', { value: {
      getCurrentPosition(ok) {
        queueMicrotask(() => ok({ timestamp: Date.now(), coords: { latitude: 31.8928, longitude: 34.8113 } }));
      }
    } });
    R.ims.forecast = R.ims.gauge = R.ims.warnings = R.google.forecast = async () => null;

    R.ims.warnings = async () => window.scenario === 'warning' ? [{
      color: 'red', type: 'גשם', he: 'אזהרת בדיקה', from: '2026-12-24 06:00', to: '2026-12-24 18:00'
    }] : null;
    window.scenario = 'return';
    const time = Array.from({ length: 193 }, (_, i) => R.hourKey(R.addDays(R.todayStr(), Math.floor(i / 24)), i % 24));
    const fetch = window.fetch;
    window.fetch = (url, opts) => String(url).includes('air-quality-api.') ?
      Promise.resolve(new Response(JSON.stringify({ hourly: { time, us_aqi: time.map(() => 42) } }))) : fetch(url, opts);
    R.fetchJSON = async url => {
      const name = window.scenario;
      const hourly = { time, temperature_2m: time.map((_, i) => (name === 'heat' ? 30 : 17) + Math.cos((i % 24 - 14) / 4) * 5),
        apparent_temperature: time.map((_, i) => name === 'heat' ? 32 + Math.cos((i % 24 - 14) / 4) * 7 : 16 + Math.cos((i % 24 - 14) / 4) * 4),
        wind_gusts_10m: time.map((_, i) => name === 'wind' ? 36 + Math.cos((i - 15) / 3) * 18 : 20),
        cloud_cover: time.map(() => 75) };
      const rain = (i, k) => {
        if (i === 9 && name === 'soon' && k < 22) return 0.8;
        if (i === 25 && name === 'midnight') return .05;
        if (i === 60 && k < 9) return 0.6;
        if (i === 9 && name === 'return') return 1;
        if (i === 10 && name === 'drizzle') return 0.1;
        if (i === 10 && name === 'trace') return 0.05;
        if (i === 20 && ['return','evening','stale','missing'].includes(name)) return 1.2;
        return 0;
      };
      hourly.precipitation = time.map((_, i) => rain(i, 25));
      if (url.includes('ensemble')) {
        for (let k = 0; k < 25; k++) hourly[k ? 'precipitation_member' + k : 'precipitation'] = time.map((_, i) => rain(i, k));
      }
      return { hourly, daily: { time: [R.todayStr()], uv_index_max: [name === 'heat' ? 10 : 3] } };
    };
    R.radar.at = async () => {
      const name = window.scenario;
      if (name === 'midnight') return { time: R.todayStr() + 'T23:30', step: 5, j: {},
        past: Array(7).fill(0), chance: Array(12).fill(0), fc: Array(12).fill(0) };
      if (name === 'missing') return null;
      const active = name === 'return', soon = name === 'soon';
      const chance = Array.from({ length: 12 }, (_, i) => (active && i < 5 || soon && i >= 3) ? .8 : 0);
      if (name === 'second') {
        const fc2 = [75, 90, 105, 120].map(lead => ({ lead, chance: .75, v: 1 }));
        return { time: R.todayStr() + 'T08:00', step: 5, area: 0.3, trend: 1, fc2,
          j: { fc2, skill: { n: 7, '120': .8, useful: .5 } }, past: Array(7).fill(0), chance, fc: chance };
      }
      return { time: R.todayStr() + (name === 'stale' ? 'T07:10' : 'T08:00'), step: 5, j: {},
        past: active ? [0,.1,.5,1.7,5.5,2,1] : Array(7).fill(0), chance, fc: chance.map(p => p * 2) };
    };
  }, { once: true }));
  await page.goto('file://' + target);
  assert.match(await page.locator('#loc-mini-t').innerText(), /רחובות/);
  const card = page.locator('.wcard').first();
  const cases = { return: /יורד גשם.*08:30.*19:00/s, soon: /20 דקות/, drizzle: /טפטוף/, second: /הערכת מכ״ם גסה/, warning: /אזהרה אדומה/,
    trace: /טפטוף חלש מתחת לסף הפס/, evening: /19:00/, heat: /מורגשת.*39°/, wind: /משבי רוח.*54/, dry: /טמפרטורה/, stale: /19:00/, missing: /19:00/ };
  const capture = async name => {
    if (process.argv[2]) await page.screenshot({ path: path.join(process.argv[2], width + '-' + name + '.png') });
  };
  for (const [name, expected] of Object.entries(cases)) {
    if (name !== 'return') {
      await page.evaluate(n => { window.scenario = n; document.querySelector('#fc-refresh').click(); }, name);
    }
    await card.locator('.wc-sum').waitFor();
    await page.waitForFunction(() => document.querySelector('.air-value')?.textContent === '42');
    await capture(name);
    assert.match(await card.locator('.wc-head').innerText(), expected, name);
    const showRadar = ['return','soon','drizzle','trace','second'].includes(name);
    assert.equal(await card.locator('.radarb').isVisible(), showRadar, name);
    if (showRadar) {
      assert.equal(await card.locator('.radarb .rain-key i').count(), 5);
      assert.equal(await card.locator('.radarb .rain-strip i').count(), 23);
    }
    if (name === 'return') {
      for (const cls of ['radar-detail', 'hourly', 'station-detail', 'why']) {
        const panel = card.locator('.' + cls);
        await panel.locator(':scope > summary').click();
        assert.equal(await panel.getAttribute('open'), '');
        await panel.locator(':scope > summary').click();
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    if (name === 'dry') {
      for (const key of ['feel', 'wind', 'temp']) {
        const button = card.locator('[data-metric="' + key + '"]');
        await button.click();
        assert.equal(await button.getAttribute('aria-pressed'), 'true');
        assert.equal(await card.locator('[data-series]:visible').getAttribute('data-series'), key);
        assert.equal(await card.locator('.focus-bars:visible i').count(), 12);
      }
    }
    if (name === 'stale' || name === 'missing') {
      assert.equal(await card.locator('.radarb').count(), 0);
      assert.ok(await card.locator('[data-retry-radar]').isVisible());
    }
    assert.ok(await page.evaluate(() => !scrollY && document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.wc-head h3,.wc-head .radarb,.day-focus,.outlook')].every(e => e.getBoundingClientRect().bottom <= innerHeight)), name + ' fit ' + width);
  }
  await page.evaluate(() => { window.scenario = 'return'; });
  await card.locator('[data-retry-radar]').click();
  await card.locator('.radarb').waitFor();
  await page.clock.setFixedTime(new Date('2026-12-24T21:30:00Z'));
  await page.evaluate(() => { window.scenario = 'midnight'; document.querySelector('#fc-refresh').click(); });
  await card.locator('.radarb').waitFor();
  assert.match(await card.locator('.timing').innerText(), /טפטוף.*00:00/);
  await page.clock.setFixedTime(new Date('2026-12-24T06:00:00Z'));
  await page.locator('[data-day="2"]').click();
  await capture('saturday');
  assert.equal(await page.locator('.dchip.on .dp').innerText(), '36%');
  assert.match(await card.locator('.wc-sum').innerText(), /כנראה יבש/);
  await card.locator('.why > summary').click();
  assert.match(await card.locator('.agree').innerText(), /0 מתוך 5/);
  await capture('why');
  await page.evaluate(() => { window.R.settings.threshold = 1; window.R.forecast.rerender(); });
  assert.equal(await page.locator('.dchip.on .dp').innerText(), '0%');
  assert.equal(await card.locator('.why').getAttribute('open'), '');
  await page.locator('[data-custom]').click();
  await page.locator('#win-card').waitFor();
  assert.equal(await page.locator('.wc-sum').first().isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Phone forecast scenarios passed at ' + width);
}
(async () => {
  const browser = await chromium.launch({ channel: process.env.CHANNEL });
  try { for (const size of [[390,844],[360,640],[320,568]]) await check(browser, ...size); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
