// Offline location lifecycle regression test. No real geolocation or network.
const assert = require('node:assert/strict');
const listeners = {};
global.window = { addEventListener: (k, f) => { listeners[k] = f; } };
global.document = { ...window, visibilityState: 'visible' };
const requests = [];
Object.defineProperty(global, 'navigator', { value: { geolocation: {
  getCurrentPosition(ok, fail, options) { requests.push({ ok, fail, options }); }
} } });
require('../js/core.js');
require('../js/places.js');
const R = window.R;
const saved = { name: 'המיקום שלי', region: 'ליד רמת אביב', lat: 32.11, lon: 34.8 };
const haifa = { name: 'חיפה', lat: 32.79, lon: 34.99 };
const storage = { home: saved, favs: [saved, haifa] };
R.store.get = k => storage[k];
R.store.set = (k, v) => { storage[k] = v; };
R.state.loc = R.homeLoc();
const elements = {};
R.$ = id => elements[id] ||= {
  addEventListener(k, fn) { this[k] = fn; },
  setAttribute() {}, classList: { toggle() {}, remove() {} }, querySelectorAll: () => []
};
R.forecast = { waitForLocation() {} };
R.toast = () => {};
R.initPlaces();
const fix = (request, age = 0) => request.ok({
  timestamp: Date.now() - age, coords: { latitude: 31.7683, longitude: 35.2137 }
});
R.locate();
assert.equal(requests[0].options.maximumAge, 0);
fix(requests[0]);
assert.equal(R.locKey(R.state.loc), '31.77,35.21');
assert.match(R.state.loc.region, /ירושלים/);
assert.equal(R.homeLoc().lat, 31.77);
for (const reason of ['stale', 1, 3]) {
  listeners.visibilitychange();
  const next = requests.at(-1);
  if (reason === 'stale') fix(next, 600000);
  else next.fail({ code: reason });
  assert.equal(R.state.loc.stale, true);
  assert.equal(R.state.loc.name, 'מיקום אחרון');
}
listeners.pageshow({ persisted: true });
const late = requests.at(-1);
const pick = fav => R.$('#loc-favs').click({ target: { closest: () => ({ dataset: { fav } }) } });
pick(1);
fix(late);
listeners.visibilitychange();
assert.equal(requests.length, 5);
assert.equal(R.state.loc.name, 'חיפה');
pick(0);
assert.equal(requests.length, 6);
fix(requests.at(-1));
assert.equal(R.state.loc.live, true);
assert.equal(R.fixedPlace(R.state.loc).live, undefined);
assert.match(R.fixedPlace(saved).name, /רמת אביב/);
console.log('Location lifecycle passed');

R.locate();
assert.equal(R.$('#skip-location').hidden, false);
R.$('#skip-location').click();
assert.equal(R.$('#skip-location').hidden, true);
assert.equal(R.locating, false);
fix(requests.at(-1));
assert.equal(R.state.loc.stale, true);
