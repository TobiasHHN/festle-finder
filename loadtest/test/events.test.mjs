import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLoadtestEvents, LT_TITLE_RE, CENTER } from '../seed/events.mjs';

const NOW = new Date('2026-07-01T10:00:00.123Z');
const TYPES = ['party', 'festival', 'concert', 'street_fest', 'club', 'other'];
const events = buildLoadtestEvents(NOW);

const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
function geohash(lat, lng, len) {
  let latR = [-90, 90], lngR = [-180, 180], even = true, bit = 0, ch = 0, out = '';
  while (out.length < len) {
    const r = even ? lngR : latR;
    const v = even ? lng : lat;
    const mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch <<= 1; r[1] = mid; }
    even = !even;
    if (++bit === 5) { out += B32[ch]; bit = 0; ch = 0; }
  }
  return out;
}
function distKm(lat, lng) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (lat - CENTER.lat) * rad, dLng = (lng - CENTER.lng) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(CENTER.lat * rad) * Math.cos(lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const len = (s) => [...s.trim()].length;
const noCtrl = (s, nl = false) => ![...s].some((c) => /\p{Cc}/u.test(c) && !(nl && c === '\n'));

test('240 unique titles LT-0001..LT-0240', () => {
  assert.equal(events.length, 240);
  const titles = events.map((e) => e.title);
  assert.equal(new Set(titles).size, 240);
  assert.ok(titles.every((t) => LT_TITLE_RE.test(t)));
  assert.equal(titles[0], 'LT-0001');
  assert.equal(titles[239], 'LT-0240');
});

test('deterministic for the same now', () => {
  assert.deepEqual(buildLoadtestEvents(NOW), events);
});

test('payloads satisfy validate.go rules', () => {
  const nowSec = Math.floor(NOW.getTime() / 1000) * 1000;
  for (const e of events) {
    assert.ok(len(e.title) >= 1 && len(e.title) <= 100 && noCtrl(e.title));
    assert.ok(len(e.description) <= 2000 && noCtrl(e.description, true));
    assert.ok(TYPES.includes(e.type));
    assert.match(e.startsAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.match(e.endsAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.ok(Date.parse(e.endsAt) >= Date.parse(e.startsAt));
    assert.ok(Date.parse(e.startsAt) >= nowSec);
    for (const f of ['street', 'zip', 'city', 'country']) {
      assert.ok(len(e.address[f]) >= 1 && len(e.address[f]) <= 100 && noCtrl(e.address[f]), f);
    }
    assert.ok(e.location.lat >= -90 && e.location.lat <= 90);
    assert.ok(e.location.lng >= -180 && e.location.lng <= 180);
    assert.ok(e.prices.length <= 20);
    for (const p of e.prices) {
      assert.ok(len(p.label) >= 1 && len(p.label) <= 50);
      assert.ok(Number.isInteger(p.amount) && p.amount >= 0 && p.amount <= 10_000_000);
      assert.equal(p.currency, 'EUR');
    }
    assert.ok(e.menu.length <= 100);
    for (const m of e.menu) {
      assert.ok(len(m.name) >= 1 && len(m.name) <= 100);
      assert.ok(Number.isInteger(m.price.amount) && m.price.amount >= 0 && m.price.amount <= 10_000_000);
      assert.equal(m.price.currency, 'EUR');
    }
  }
});

test('geography: >= 20 within 25 km, >= 4 geohash-4 cells, none beyond ~41 km', () => {
  const near = events.filter((e) => distKm(e.location.lat, e.location.lng) <= 25);
  assert.ok(near.length >= 20, `near=${near.length}`);
  const cells = new Set(near.map((e) => geohash(e.location.lat, e.location.lng, 4)));
  assert.ok(cells.size >= 4, `cells=${cells.size}`);
  assert.ok(events.every((e) => distKm(e.location.lat, e.location.lng) <= 41));
});

test('all 6 types present', () => {
  assert.deepEqual(new Set(events.map((e) => e.type)), new Set(TYPES));
});

test('startsAt within (now, now+60d]', () => {
  const lo = NOW.getTime(), hi = lo + 60 * 86400 * 1000;
  for (const e of events) {
    const t = Date.parse(e.startsAt);
    assert.ok(t > lo && t <= hi, e.startsAt);
  }
});
