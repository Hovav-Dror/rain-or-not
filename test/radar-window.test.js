// Deterministic radar-window regression. CHANNEL=chrome node test/radar-window.test.js [shots]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const url = process.env.WEATHER_TEST_URL || 'file://' + path.resolve(__dirname, '../index.html');

async function check(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 640 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    return u.protocol === 'file:' || (u.origin === new URL(url).origin && u.pathname.startsWith('/weather/'))
      ? route.continue() : route.abort();
  });
  await page.clock.setFixedTime(new Date('2026-12-26T08:52:00Z'));
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const R = window.R;
    R.ims.gauge = R.ims.forecast = R.ims.warnings = R.google.forecast = async () => null;
    const time = Array.from({ length: 193 }, (_, i) => R.hourKey(R.addDays(R.todayStr(), Math.floor(i / 24)), i % 24));
    window.sample = 'photo';
    R.fetchJSON = async url => {
      const name = window.sample;
      const hourly = { time, temperature_2m: time.map(() => 20), precipitation: time.map((_, i) =>
        i === 20 ? 1 : i === 11 && name === 'conflict' ? 1 : 0) };
      // A general rain indication for 10–11, no drizzle in that hour.
      if (name === 'photo' && url.includes('cloud_cover')) hourly.precipitation_probability = time.map((_, i) => i === 11 ? 20 : 0);
      if (url.includes('ensemble') && ['photo','secondOnly','conflict','full','gap','skipped','short','stale','old','missing'].includes(name)) {
        for (let k = 1; k < 25; k++) hourly['precipitation_member' + k] =
          time.map((_, i) => i === 13 && k <= 8 ? .1 : 0);
      }
      return { hourly };
    };
    R.radar.at = async () => {
      const name = window.sample;
      if (name === 'missing') return null;
      const fc = Array(12).fill(0), chance = fc.slice(), past = Array(7).fill(0);
      if (name === 'wet') { past[6] = 1; fc.fill(1,0,6); chance.fill(.8,0,6); }
      if (name === 'gap') fc[7] = null;
      if (name === 'short') { fc.pop(); chance.pop(); }
      if (name === 'trace') fc[5] = .1;
      const stamp = { stale:'10:10', old:'10:25', photo:'10:40', secondOnly:'10:40' }[name] || '10:50';
      const time = R.todayStr() + 'T' + stamp;
      const frames = fc.map((_, i) => {
        const { h, m } = R.radar.plus(time, (i + 1) * 5);
        return { t: R.todayStr() + 'T' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') };
      });
      if (name === 'skipped') frames[7] = frames[8];
      return { time, j: { fc: frames }, step: 5, past, fc, chance };
    };
  }, { once: true }));
  const target = new URL(url);
  target.searchParams.set('lat', '31.89');
  target.searchParams.set('lon', '34.81');
  await page.goto(target.href, { waitUntil: 'domcontentloaded' });
  const card = page.locator('.wcard').first();
  for (const name of ['photo','secondOnly','full','conflict','gap','skipped','short','stale','old','missing','wet','trace','dry']) {
    if (name === 'full') await page.clock.setFixedTime(new Date('2026-12-26T08:50:00Z'));
    if (name !== 'photo') await page.evaluate(n => { window.sample = n; document.querySelector('#fc-refresh').click(); }, name);
    await card.locator('.wc-sum').waitFor();
    const title = await card.locator('.wc-sum').innerText();
    const line = await card.locator('.timing').allInnerTexts();
    const phase = await card.locator('.phase').allInnerTexts();
    if (process.argv[2]) await page.screenshot({ path: path.join(process.argv[2], width + '-' + name + '.png') });
    if (width === 390) console.log(name, title, line.join(''), phase.join(''));
    if (['photo','secondOnly','full','conflict'].includes(name)) {
      assert.equal(title, ['photo','secondOnly'].includes(name) ? 'יבש לפי המכ״ם עד 11:40' : 'יבש בשעה הקרובה לפי המכ״ם');
      assert.match(phase[0], /בשעה השנייה ייתכן טפטוף לפי המודלים/);
      const ticks = card.locator('.rax span');
      assert.deepEqual(await ticks.allTextContents(), ['photo','secondOnly'].includes(name)
        ? ['10:10', 'עכשיו', '11:15', '11:40', '12:40']
        : ['10:20', 'עכשיו', '11:20', '11:50', '12:50']);
      assert.ok(await ticks.evaluateAll(labels => labels.every((label, i) =>
        !i || label.getBoundingClientRect().left > labels[i - 1].getBoundingClientRect().right)));
      assert.doesNotMatch(line.join(''), /טפטוף/);
      assert.match(await card.locator('.outlook').innerText(), /19:00/);
      if (name === 'photo') assert.match(line[0], /התחזית השעתית.*10:00–11:00/);
      if (name === 'conflict') assert.match(line[0], /התחזיות הראשיות.*10:00–11:00/);
      if (name === 'secondOnly' || name === 'full') assert.deepEqual(line, []);
      assert.ok(await card.locator('.phase').evaluate(e => e.getBoundingClientRect().bottom <= innerHeight));
    } else if (name === 'wet') assert.match(title, /יורד גשם/);
    else if (name === 'trace') assert.match(title, /אות חלש/);
    else assert.doesNotMatch(title, /יבש.*מכ״ם|מכ״ם.*יבש/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  await page.close();
}
(async () => {
  const browser = await chromium.launch({ channel: process.env.CHANNEL });
  try { for (const width of [390, 360, 320]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
