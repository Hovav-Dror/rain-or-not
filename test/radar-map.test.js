// Offline street radar regression. CHANNEL=chrome uses an installed Chrome.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function check(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 600 });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.route('**/*', route => route.request().url().startsWith('file://') ? route.continue() : route.abort());
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const R = window.R, day = R.todayStr();
    R.fetchJSON = async () => ({ time0: day + 'T00:00', lats: [32], lons: [35], p: [Array(48).fill(0)] });
    const frame = (time, level) => ({ t: day + 'T' + time, d: [level, 10000] });
    const latest = frame('08:00', 1);
    window.testLatest = latest;
    R.radar.load = async () => ({
      time: day + 'T08:00', step: 5, levels: [.05, .3, 1.5, 5],
      grid: { n: 33, s: 31, w: 34, e: 36, nx: 100, ny: 100 },
      past: [frame('07:55', 0), latest], fc: [frame('08:05', 4)]
    });
  }, { once: true }));
  await page.goto('file://' + path.resolve(__dirname, '../index.html') + '?tab=map&lat=32&lon=35');
  const image = page.locator('.radar-cells');
  await image.waitFor();
  await page.locator('#street-warning').waitFor();
  const centered = async () => {
    const box = await page.locator('#street-radar').boundingBox();
    const dot = await page.locator('.leaflet-overlay-pane path').nth(1).boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - dot.x - dot.width / 2) < 2);
    assert.ok(Math.abs(box.y + box.height / 2 - dot.y - dot.height / 2) < 2);
  };
  await centered();
  const current = await image.getAttribute('src'), before = await image.boundingBox();
  // Grid width at 32°N is about 189 km. Use the shorter axis for the visible radius.
  const viewport = await page.locator('#street-radar').boundingBox();
  const radius = Math.min(viewport.width, viewport.height) * 189 / (2 * before.width);
  assert.ok(radius >= 19 && radius <= 24, 'regional opening radius ' + radius);
  const recenter = async offset => {
    await page.evaluate(dx => {
      const cells = R.radar.cells(window.testLatest);
      cells.fill(dx === 0 ? 1 : 0);
      if (dx > 0) cells[50 * 100 + 50 + dx] = 1;
    }, offset);
    await page.click('[data-rgo="local"]');
    await centered();
    return (await image.boundingBox()).width;
  };
  assert.equal(await recenter(-1), before.width, 'dry');
  assert.equal(await recenter(30), before.width, 'distant rain');
  const wider = await recenter(16);
  assert.ok(wider < before.width * .65, 'rain about 30 km away');
  await page.click('[data-rstep="1"]');
  assert.equal((await image.boundingBox()).width, wider, 'time step preserves zoom');
  await page.click('[data-rgo="now"]');
  await recenter(0);
  await page.click('.leaflet-control-zoom-in');
  await page.waitForFunction(w => document.querySelector('.radar-cells').offsetWidth > w * 1.9, before.width);
  await centered();
  await page.click('[data-rstep="1"]');
  assert.notEqual(await image.getAttribute('src'), current);
  assert.ok((await image.boundingBox()).width > before.width * 1.9, 'manual zoom preserved');
  assert.match(await page.innerText('#radar-tag'), /הערכה/);
  await page.click('[data-rgo="now"]');
  assert.equal(await image.getAttribute('src'), current);
  await page.click('[data-rstep="-1"]');
  assert.equal(await page.innerText('#radar-tag'), 'מכ״ם');
  await page.evaluate(() => R.setLoc({ name: 'המיקום שלי', lat: 32.79, lon: 34.99 }));
  await centered();
  assert.match(await page.innerText('[data-rgo="local"]'), /המיקום שלי/);
  await page.click('[data-rgo="country"]');
  await page.locator('canvas[data-k=radar]').waitFor();
  await page.click('[data-rgo="local"]');
  await centered();
  for (const view of ['median', '0', 'all', 'radar']) {
    const button = page.locator(`[data-view="${view}"]`);
    // Leave enough page below the selector to compensate for a shorter map.
    await button.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - innerHeight * .75));
    const before = await button.boundingBox();
    await button.click();
    const map = await page.locator('#street-radar,.mapone,.mapgrid').boundingBox();
    const timeline = await page.locator('.map-tl').boundingBox();
    const choices = await page.locator('.map-views').boundingBox();
    assert.ok(timeline.y + timeline.height <= map.y && map.y + map.height <= choices.y);
    const after = await button.boundingBox();
    assert.ok(Math.abs(after.y - before.y) < 2, `${width} ${view} moved from ${before.y} to ${after.y}`);
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log('ok - radar at ' + width + 'px');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.CHANNEL });
  try { for (const width of [320, 390, 1366]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
