// Offline Playwright regression test. Set CHANNEL=chrome to use an installed Chrome.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function check(browser, width) {
  const touch = width < 600;
  const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: touch, isMobile: touch });
  await page.clock.setFixedTime(new Date('2026-12-24T06:00:00Z'));
  await page.route('**/*', route => route.request().url().startsWith('file://') ? route.continue() : route.abort());
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const R = window.R;
    R.nowHour = () => 8;
    const time = Array.from({ length: 49 }, (_, i) => R.hourKey(R.addDays(R.todayStr(), Math.floor(i / 24)), i % 24));
    const precipitation = time.map((_, i) => i % 24 === 9 ? 0.4 : 0);
    R.fetchJSON = async () => ({ hourly: { time, precipitation, temperature_2m: time.map(() => 14) } });
    R.ims.forecast = R.ims.gauge = R.ims.warnings = R.google.forecast = async () => null;
    R.radar.at = async () => ({
      time: R.todayStr() + 'T07:50', step: 5, j: {}, past: [0, 0.05, 0.3, 1.5, 5, 2, 1],
      fc: [1, 5, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0], chance: [1, 0.8, 0.1, 0.4, 0, 0, 0, 0, 0, 0, 0, 0]
    });
  }, { once: true }));
  await page.goto('file://' + path.resolve(__dirname, '../index.html') + '?lat=31.89&lon=34.81');
  const radar = page.locator('.radarb .rain-strip');
  const day = page.locator('.daystrip .rain-strip').first();
  const key = page.locator('.rain-key');
  await radar.waitFor();
  assert.equal(await radar.locator('i.now').count(), 1);
  assert.equal(await radar.getAttribute('aria-valuenow'), '8');
  assert.match(await radar.getAttribute('aria-valuetext'), /^08:00 · הערכת מכ״ם לפי תנועת הגשם\n/);
  assert.match(await radar.locator('i').nth(6).getAttribute('data-tip'), /^07:50 · סריקת מכ״ם\n/);
  assert.deepEqual(await page.locator('.radarb .rax span').allTextContents(), ['07:20', 'עכשיו', '08:25', '08:50']);
  assert.ok(await page.locator('.radarb').evaluate(chart => {
    const center = el => el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
    return Math.abs(center(chart.querySelector('i.now')) - center(chart.querySelector('.rax .now'))) < 1;
  }));
  assert.equal(await key.count(), 1);
  assert.equal(await key.locator('i').count(), 5);
  assert.ok(await key.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
  const heights = await radar.locator('i').evaluateAll(bars => bars.slice(0, 5).map(b => b.offsetHeight));
  assert.ok(heights.every((h, i) => !i || h > heights[i - 1]));
  assert.match(await radar.locator('i').nth(9).getAttribute('class'), /i0/);
  assert.match(await radar.locator('i').nth(10).getAttribute('data-tip'), /בסביבה/);
  const inspect = async (strip, i) => {
    const bar = strip.locator('i').nth(i);
    if (touch) await bar.tap(); else await bar.hover();
    assert.match(await strip.getAttribute('class'), /inspecting/);
    return strip.getAttribute('aria-valuetext');
  };
  const table = page.locator('.hourly');
  await table.locator('summary').first().click();
  const top = await table.evaluate(el => el.offsetTop);
  assert.match(await inspect(radar, 8), /08:00.*5 מ״מ לשעה.*80%/s);
  assert.match(await inspect(day, 8), /08:00.*0.4 מ״מ.*100%/);
  assert.equal(await table.evaluate(el => el.offsetTop), top);
  await day.press('End');
  await day.press('ArrowLeft');
  assert.match(await day.getAttribute('aria-valuetext'), /^22:00/);
  await day.press('Escape');
  assert.equal(await page.locator('.inspecting').count(), 0);
  await page.evaluate(() => { window.R.radar.at = async () => null; });
  await page.click('#fc-refresh');
  await page.waitForSelector('.daystrip .rain-key');
  assert.equal(await key.count(), 1);
  await inspect(page.locator('.compact .rain-strip'), 8);
  assert.equal(await page.locator('[data-day="0"]').getAttribute('aria-pressed'), 'true');
  await page.click('.cp-open');
  assert.equal(await page.locator('[data-day="1"]').getAttribute('aria-pressed'), 'true');
  await page.close();
  console.log('ok - rain bars at ' + width + 'px');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.CHANNEL });
  try { for (const width of [320, 390, 1366]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
