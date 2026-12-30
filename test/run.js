const { chromium } = require('playwright');
const path = require('path');
const { respond } = require('./mock.js');
const OUT = process.argv[2] || '/tmp/shots';
require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: +process.env.W || 1100, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.includes('open-meteo.com')) {
      const j = respond(url);
      return route.fulfill({ status: j.__status || 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j) });
    }
    if (url.startsWith('file://')) return route.continue();
    return route.abort();
  });
  const base = 'file://' + path.resolve(__dirname, '../index.html');
  await page.goto(base + '?lat=31.89&lon=34.81');
  await page.waitForSelector('.wcard', { timeout: 8000 });
  await page.click('#add-win');
  await page.waitForTimeout(300);
  await page.$eval('.wcard details', d => d.open = true);
  await page.screenshot({ path: OUT + '/1-forecast.png', fullPage: true });
  // location search
  await page.fill('#loc-q', 'חיפ');
  await page.waitForTimeout(500);
  await page.screenshot({ path: OUT + '/2-search.png' });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  // backtest
  await page.click('[data-tab=backtest]');
  await page.fill('#bt-date', (() => { const d = new Date(Date.now() - 10 * 864e5); return d.toISOString().slice(0, 10); })());
  await page.click('#bt-form button[type=submit]');
  await page.waitForSelector('#bt-chart svg', { timeout: 8000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '/3-backtest.png', fullPage: true });
  // stats
  await page.click('[data-tab=stats]');
  await page.click('#st-form button[type=submit]');
  await page.waitForSelector('#st-chart svg', { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '/4-stats.png', fullPage: true });
  await page.click('[data-lead="3"]');
  await page.selectOption('#st-metric', 'csi');
  await page.waitForTimeout(200);
  // click contested day -> backtest
  const row = await page.$('#st-out tr[data-day]');
  if (row) { await row.click(); await page.waitForSelector('#bt-chart svg'); }
  // back to forecast: should show star + calibration
  await page.click('[data-tab=forecast]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: OUT + '/5-forecast-after.png', fullPage: true });
  console.log('URL', page.url().split('?')[1]);
  console.log(errors.length ? errors.join('\n') : 'NO ERRORS');
  await browser.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
