// Offline tests of the sample data (feature 018, T-8): event data against the API limits, the PNG, the whole
// seed against a small fake API (fresh, second run, partly existing data, failures), and the login helper.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { buildEvents, makePng, berlinParts, berlinWallToUtc, seed, SeedError, IMAGE_EVENT_TITLE } from '../seed.mjs';
import { login, LoginError, parseLoginForm, codeFromLocation, createJar, callbackUrlFor } from '../lib/login.mjs';

const TYPES = ['party', 'festival', 'concert', 'street_fest', 'club', 'other'];
const PASSWORDS = { visitor: 'Aa1VisitorSecretPw', organizer: 'Aa1OrganizerSecretPw', applicant: 'Aa1ApplicantSecretPw', admin: 'Aa1AdminSecretPw' };
const LOGINS = Object.fromEntries(Object.entries(PASSWORDS).map(([r, p]) => [r, { email: `${r}@example.test`, password: p }]));
const DAY = 24 * 3600 * 1000;
const NOWS = [
  '2026-12-17T10:00:00Z', '2026-12-31T23:30:00Z', '2027-01-31T12:00:00Z', '2027-02-28T22:00:00Z', '2027-03-26T08:00:00Z',
  '2027-03-27T12:00:00Z', '2027-03-28T00:30:00Z', '2027-10-30T08:00:00Z', '2027-10-31T00:30:00Z', '2028-02-28T23:59:00Z',
  '2028-12-31T23:59:59Z', '2026-07-04T06:00:00Z', '2026-07-05T16:00:00Z',
].map((s) => new Date(s));

const CITY_CENTERS = {
  Konstanz: [47.6603, 9.1758], Radolfzell: [47.7366, 8.9695], Meersburg: [47.6942, 9.2706], Berlin: [52.52, 13.405],
  Hamburg: [53.5511, 9.9937], 'München': [48.1351, 11.582], 'Köln': [50.9375, 6.9603], Leipzig: [51.3397, 12.3731], Stuttgart: [48.7758, 9.1829],
};

function km(a, b) {
  const R = 6371;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- event data ----------

test('events: valid against the API limits, for several "now" values', () => {
  for (const now of NOWS) {
    const evs = buildEvents(now);
    assert.equal(evs.length, 12);
    const titles = new Set();
    for (const e of evs) {
      const where = `${e.title} @ ${now.toISOString()}`;
      assert.ok(e.title.length >= 1 && [...e.title].length <= 100, where);
      assert.ok(!titles.has(e.title), `duplicate title ${e.title}`);
      titles.add(e.title);
      assert.ok(e.description.length > 40 && [...e.description].length <= 2000, where);
      assert.ok(![...e.description].some((c) => /\p{Cc}/u.test(c) && c !== '\n'), `${where}: control character`);
      assert.ok(![...e.title].some((c) => /\p{Cc}/u.test(c)), where);
      assert.ok(TYPES.includes(e.type), where);
      for (const k of ['street', 'zip', 'city', 'country']) assert.ok(e.address[k] && [...e.address[k]].length <= 100, `${where} ${k}`);
      assert.ok(Math.abs(e.location.lat) <= 90 && Math.abs(e.location.lng) <= 180, where);
      assert.ok(e.prices.length <= 20 && e.menu.length <= 100, where);
      for (const p of e.prices) {
        assert.ok(p.label && [...p.label].length <= 50, where);
        assert.ok(Number.isInteger(p.amount) && p.amount >= 0 && p.amount <= 10_000_000 && p.currency === 'EUR', where);
      }
      for (const m of e.menu) {
        assert.ok(m.name && [...m.name].length <= 100, where);
        assert.ok(Number.isInteger(m.price.amount) && m.price.amount >= 0 && m.price.amount <= 10_000_000 && m.price.currency === 'EUR', where);
      }
      assert.match(e.startsAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      assert.match(e.endsAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      const s = Date.parse(e.startsAt);
      assert.ok(s >= now.getTime() + DAY, `${where}: starts less than a day ahead`);
      assert.ok(s <= now.getTime() + 60 * DAY, `${where}: starts more than 60 days ahead`);
      assert.ok(Date.parse(e.endsAt) > s, where);
      const h = berlinParts(new Date(s)).h;
      assert.ok(h >= 11 && h <= 23, `${where}: odd local start hour ${h}`);
    }
  }
});

test('events: all six types, at least five cities, coordinates match the city', () => {
  const evs = buildEvents(NOWS[0]);
  assert.deepEqual([...new Set(evs.map((e) => e.type))].sort(), [...TYPES].sort());
  assert.ok(new Set(evs.map((e) => e.address.city)).size >= 5);
  assert.ok(evs.some((e) => e.prices.length > 0) && evs.some((e) => e.menu.length > 0));
  for (const e of evs) {
    const c = CITY_CENTERS[e.address.city];
    assert.ok(c, `unknown city ${e.address.city}`);
    assert.ok(km(c, [e.location.lat, e.location.lng]) < 20, `${e.title}: coordinates far from ${e.address.city}`);
  }
  assert.ok(evs.some((e) => e.title === IMAGE_EVENT_TITLE));
});

test('events: local start times do not move with daylight saving or the date', () => {
  const wall = (now) => buildEvents(now).map((e) => { const p = berlinParts(new Date(e.startsAt)); return `${p.h}:${String(p.mi).padStart(2, '0')}`; });
  const ref = wall(NOWS[0]);
  for (const now of NOWS) assert.deepEqual(wall(now), ref, now.toISOString());
});

test('events: the app default (Konstanz, 25 km, from today) and the weekend filter show events', () => {
  for (let i = 0; i < 14; i++) {
    const now = new Date(Date.UTC(2026, 11, 17 + i, 12, 0)); // each weekday, across the year change
    const evs = buildEvents(now);
    const near = evs.filter((e) => km(CITY_CENTERS.Konstanz, [e.location.lat, e.location.lng]) <= 25);
    assert.ok(near.length >= 3, `${now.toISOString()}: events near Konstanz ${near.length}`);
    const weekend = evs.filter((e) => {
      const dow = new Date(e.startsAt).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Europe/Berlin' });
      return (dow === 'Sat' || dow === 'Sun') && Date.parse(e.startsAt) < now.getTime() + 9 * DAY;
    });
    assert.ok(weekend.length >= 2, `${now.toISOString()}: events on the coming weekend ${weekend.length}`);
  }
});

test('time helpers: Berlin wall time to UTC around the daylight saving changes', () => {
  assert.equal(berlinWallToUtc(2027, 1, 15, 20, 0).toISOString(), '2027-01-15T19:00:00.000Z');
  assert.equal(berlinWallToUtc(2027, 7, 1, 20, 0).toISOString(), '2027-07-01T18:00:00.000Z');
  assert.equal(berlinWallToUtc(2027, 3, 27, 23, 0).toISOString(), '2027-03-27T22:00:00.000Z'); // still winter time
  assert.equal(berlinWallToUtc(2027, 3, 28, 20, 0).toISOString(), '2027-03-28T18:00:00.000Z'); // summer time
  assert.equal(berlinWallToUtc(2027, 10, 30, 23, 0).toISOString(), '2027-10-30T21:00:00.000Z');
  assert.equal(berlinWallToUtc(2027, 10, 31, 20, 0).toISOString(), '2027-10-31T19:00:00.000Z');
  assert.equal(berlinWallToUtc(2027, 1, 32, 12, 0).toISOString(), '2027-02-01T11:00:00.000Z'); // day overflow rolls the month
});

// ---------- PNG ----------

test('png: signature, header, checksums, decodes to 640x360, under the 5 MiB upload limit', () => {
  const png = makePng();
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(png.length > 1000 && png.length < 5 * 1024 * 1024, `size ${png.length}`);
  let off = 8;
  const types = [];
  let idat = Buffer.alloc(0);
  let width = 0;
  let height = 0;
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    const data = png.subarray(off + 8, off + 8 + len);
    const crc = png.readUInt32BE(off + 8 + len);
    assert.equal(crc, zlib.crc32(png.subarray(off + 4, off + 8 + len)), `crc of ${type}`);
    types.push(type);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); assert.equal(data[8], 8); assert.equal(data[9], 2); }
    if (type === 'IDAT') idat = Buffer.concat([idat, data]);
    off += 12 + len;
  }
  assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
  assert.deepEqual([width, height], [640, 360]);
  assert.equal(zlib.inflateSync(idat).length, (1 + 640 * 3) * 360);
});

// ---------- login helper ----------

test('login helper: form parser, redirect parser, cookie jar', () => {
  const html = '<html><form method="get" action="/search"><input name="q"></form>'
    + '<form method="POST" action="/login?client_id=c&amp;state=s"><input type="hidden" name="_csrf" value="a&amp;b"/>'
    + '<input name="username"><input type="password" name="password"><input type="submit" name="go" value="Sign in"></form></html>';
  const f = parseLoginForm(html);
  assert.equal(f.action, '/login?client_id=c&state=s');
  assert.deepEqual(f.fields, { _csrf: 'a&b', username: '', password: '' });
  assert.equal(parseLoginForm('<form action="/x"><input name="q"></form>'), null);
  const cb = 'http://localhost:8081/auth/callback';
  assert.equal(codeFromLocation(`${cb}?code=abc&state=S`, cb, 'S'), 'abc');
  assert.equal(codeFromLocation('http://localhost:8082/login?x=1', cb, 'S'), null);
  assert.throws(() => codeFromLocation(`${cb}?code=abc&state=other`, cb, 'S'), LoginError);
  assert.throws(() => codeFromLocation(`${cb}?error=access_denied&state=S`, cb, 'S'), /access_denied/);
  assert.equal(callbackUrlFor('admin', 'http://localhost:8081'), 'http://localhost:8081/admin/auth/callback');
  assert.equal(callbackUrlFor('user', 'http://localhost:8081'), 'http://localhost:8081/auth/callback');
  const jar = createJar();
  jar.absorb(['a=1; Path=/; HttpOnly', 'b=2; Secure', 'c=3']);
  jar.absorb(['c=; Max-Age=0; Path=/', 'a=9']);
  assert.equal(jar.header(), 'a=9; b=2');
});

function fakeCognito({ password = 'good', cookieName = 'sess' } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const headers = init.headers ?? {};
    calls.push({ method: init.method ?? 'GET', path: u.pathname, cookie: headers.cookie, origin: headers.origin });
    const redirect = (loc, extra = {}) => new Response(null, { status: 302, headers: { location: loc, ...extra } });
    if (u.pathname === '/oauth2/authorize') {
      assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
      assert.ok(u.searchParams.get('code_challenge'));
      globalThis.__state = u.searchParams.get('state');
      return redirect(`/login?client_id=${u.searchParams.get('client_id')}`);
    }
    if (u.pathname === '/login' && (init.method ?? 'GET') === 'GET') {
      return new Response('<form method="post" action="/login?client_id=c"><input type="hidden" name="_csrf" value="tok"><input name="username"><input name="password" type="password"></form>',
        { status: 200, headers: { 'content-type': 'text/html', 'set-cookie': `${cookieName}=1; Path=/` } });
    }
    if (u.pathname === '/login') {
      const b = new URLSearchParams(init.body);
      assert.equal(b.get('_csrf'), 'tok');
      assert.equal(headers.cookie, `${cookieName}=1`);
      if (b.get('password') !== password) return new Response('<form><input name="password"></form>', { status: 200 });
      return redirect(`http://localhost:8081/auth/callback?code=CODE1&state=${globalThis.__state}`);
    }
    if (u.pathname === '/oauth2/token') {
      const b = new URLSearchParams(init.body);
      assert.equal(b.get('code'), 'CODE1');
      assert.ok(b.get('code_verifier'));
      return Response.json({ id_token: 'ID', access_token: 'AC', refresh_token: 'RF', expires_in: 3600 });
    }
    return new Response('nope', { status: 404 });
  };
  return { fetchImpl, calls };
}

test('login helper: full PKCE login against a fake provider; the callback is never called', async () => {
  const { fetchImpl, calls } = fakeCognito();
  const t = await login({ proxyUrl: 'http://localhost:8082', clientId: 'cid', redirectUri: 'http://localhost:8081/auth/callback', username: 'u@example.test', password: 'good', fetchImpl });
  assert.equal(t.idToken, 'ID');
  assert.deepEqual(calls.map((c) => c.path), ['/oauth2/authorize', '/login', '/login', '/oauth2/token']);
  assert.ok(calls.every((c) => c.origin === undefined), 'no Origin on the pages, like a browser form');
});

test('login helper: a wrong password fails without echoing it', async () => {
  const { fetchImpl } = fakeCognito();
  await assert.rejects(
    login({ proxyUrl: 'http://localhost:8082', clientId: 'cid', redirectUri: 'http://localhost:8081/auth/callback', username: 'u@example.test', password: 'SecretWrongPw', fetchImpl }),
    (e) => e instanceof LoginError && !e.message.includes('SecretWrongPw') && /rejected/.test(e.message),
  );
});

// ---------- fake API ----------

const APP_ORIGIN = 'http://localhost:8081';
const PROXY = 'http://localhost:8082';

function fakeApi(now, init = {}) {
  const st = {
    profiles: new Set(init.profiles ?? []), requests: new Map(init.requests ?? []), creators: new Set(init.creators ?? []),
    events: new Map(init.events ?? []), nextId: 1, uploads: [], objects: new Map(), log: [], failOn: init.failOn ?? null, pageSize: init.pageSize ?? 5,
  };
  const subOf = (role) => `sub-${role}`;
  const roleOf = (tok) => /^tok-(\w+)-/.exec(tok ?? '')?.[1];
  const json = (status, body) => (status === 204 ? new Response(null, { status }) : Response.json(body ?? {}, { status }));
  const err = (status, code) => json(status, { error: { code, message: code } });
  const validate = (b, isCreate) => {
    if (!b || typeof b.title !== 'string' || b.title.length < 1 || [...b.title].length > 100) return 'title';
    if (!TYPES.includes(b.type)) return 'type';
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(b.startsAt)) return 'startsAt';
    if (isCreate && Date.parse(b.startsAt) < now.getTime()) return 'startsAt past';
    if (b.endsAt && Date.parse(b.endsAt) < Date.parse(b.startsAt)) return 'endsAt';
    for (const k of ['street', 'zip', 'city', 'country']) if (!b.address?.[k]) return `address.${k}`;
    if (typeof b.location?.lat !== 'number' || typeof b.location?.lng !== 'number') return 'location';
    return null;
  };

  const fetchImpl = async (url, initReq = {}) => {
    const u = new URL(url);
    const method = initReq.method ?? 'GET';
    const headers = Object.fromEntries(Object.entries(initReq.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    st.log.push({ method, path: u.pathname, origin: headers.origin });
    if (st.failOn && st.failOn.method === method && st.failOn.test.test(u.pathname)) return err(st.failOn.status, st.failOn.code);
    if (u.pathname === '/_local/upload') {
      const fd = initReq.body;
      assert.ok(fd instanceof FormData);
      const keys = [...fd.keys()];
      assert.equal(keys[keys.length - 1], 'file', 'file field last');
      const file = fd.get('file');
      st.objects.set(fd.get('key'), Buffer.from(await file.arrayBuffer()));
      return new Response(null, { status: 204 });
    }
    const tok = (headers.authorization ?? '').replace(/^Bearer /, '');
    const role = roleOf(tok);
    if (!role) return err(401, 'UNAUTHORIZED');
    const sub = subOf(role);
    const body = initReq.body ? JSON.parse(initReq.body) : undefined;
    const isCreator = (r) => st.creators.has(subOf(r));
    const route = `${method} ${u.pathname}`;
    if (route === 'POST /users') {
      const had = st.profiles.has(sub);
      st.profiles.add(sub);
      return json(had ? 200 : 201, { id: sub });
    }
    if (route === 'GET /me') {
      if (role === 'admin') return err(403, 'FORBIDDEN');
      return json(200, { sub, groups: isCreator(role) ? ['creator'] : [], issuer: 'x' });
    }
    if (route === 'GET /me/organizer-request') {
      return st.requests.has(sub) ? json(200, st.requests.get(sub)) : err(404, 'ORGANIZER_REQUEST_NOT_FOUND');
    }
    if (route === 'POST /organizer-requests') {
      if (isCreator(role)) return err(409, 'ALREADY_APPROVED');
      const cur = st.requests.get(sub);
      if (cur && cur.status !== 'rejected') return err(409, 'REQUEST_PENDING');
      st.requests.set(sub, { userId: sub, status: 'pending', ...body });
      return json(201, st.requests.get(sub));
    }
    const ap = /^\/admin\/organizer-requests\/([^/]+)\/approve$/.exec(u.pathname);
    if (method === 'POST' && ap) {
      if (role !== 'admin') return err(403, 'FORBIDDEN');
      const r = st.requests.get(decodeURIComponent(ap[1]));
      if (!r) return err(404, 'ORGANIZER_REQUEST_NOT_FOUND');
      if (r.status !== 'pending') return err(409, 'REQUEST_NOT_PENDING');
      r.status = 'approved';
      st.creators.add(r.userId);
      return json(200, r);
    }
    if (!isCreator(role)) return err(403, 'FORBIDDEN');
    if (route === 'GET /me/events') {
      const all = [...st.events.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      const start = Number(u.searchParams.get('cursor') || 0);
      const page = all.slice(start, start + st.pageSize);
      const next = start + st.pageSize < all.length ? String(start + st.pageSize) : null;
      return json(200, { items: page, nextCursor: next });
    }
    if (route === 'POST /events') {
      const bad = validate(body, true);
      if (bad) return err(400, `VALIDATION_ERROR ${bad}`);
      const id = `ev${st.nextId++}`;
      const e = { ...body, id, organizerId: sub, status: 'published', imageKeys: [] };
      st.events.set(id, e);
      return json(201, e);
    }
    if (route === 'POST /uploads') {
      if (body.contentType !== 'image/png' || !(body.size >= 1 && body.size <= 5 * 1024 * 1024)) return err(400, 'VALIDATION_ERROR');
      const key = `images/${sub}/01ARZ3NDEKTSV4RRFFQ69G5FA${st.uploads.length}.png`;
      st.uploads.push(key);
      return json(200, { key, url: `${PROXY}/_local/upload`, fields: { key, policy: 'p', signature: 's' }, expiresAt: 'x' });
    }
    const put = /^\/events\/([^/]+)$/.exec(u.pathname);
    if (method === 'PUT' && put) {
      const cur = st.events.get(put[1]);
      if (!cur) return err(404, 'EVENT_NOT_FOUND');
      const bad = validate(body, false);
      if (bad) return err(400, `VALIDATION_ERROR ${bad}`);
      for (const k of body.imageKeys ?? []) if (!st.objects.has(k)) return err(400, 'VALIDATION_ERROR imageKeys');
      const e = { id: cur.id, organizerId: cur.organizerId, status: cur.status, ...body };
      st.events.set(cur.id, e);
      return json(200, e);
    }
    return err(404, 'NOT_FOUND');
  };
  return { st, fetchImpl };
}

function makeLogin() {
  let n = 0;
  return async ({ username, clientId, redirectUri }) => {
    assert.match(redirectUri, /^http:\/\/localhost:8081\/(admin\/)?auth\/callback$/);
    const role = username.split('@')[0];
    assert.equal(clientId, role === 'admin' ? 'admin-client' : 'user-client');
    return { idToken: `tok-${role}-${++n}` };
  };
}

async function runSeed(api, now, extra = {}) {
  const out = [];
  const result = await seed({
    proxyUrl: PROXY, appOrigin: APP_ORIGIN, userClientId: 'user-client', adminClientId: 'admin-client', logins: LOGINS,
    log: (m) => out.push(m), fetchImpl: api.fetchImpl, loginImpl: makeLogin(), now: () => now, ...extra,
  });
  return { result, out };
}

const NOW = new Date('2026-12-17T10:00:00Z');

test('seed: fresh start creates profiles, roles, request, 12 events and one image', async () => {
  const api = fakeApi(NOW);
  const { result, out } = await runSeed(api, NOW);
  const st = api.st;
  assert.equal(st.profiles.size, 3);
  assert.ok(!st.profiles.has('sub-admin'));
  assert.equal(st.requests.get('sub-organizer').status, 'approved');
  assert.ok(st.creators.has('sub-organizer'));
  assert.equal(st.requests.get('sub-applicant').status, 'pending');
  assert.ok(!st.creators.has('sub-applicant'));
  assert.equal(st.events.size, 12);
  assert.equal(result.created, 12);
  assert.deepEqual([...new Set([...st.events.values()].map((e) => e.type))].sort(), [...TYPES].sort());
  const withImage = [...st.events.values()].filter((e) => e.imageKeys.length > 0);
  assert.equal(withImage.length, 1);
  assert.equal(withImage[0].title, IMAGE_EVENT_TITLE);
  assert.equal(withImage[0].description.length > 0, true, 'PUT kept the description');
  assert.equal(withImage[0].prices.length, 2, 'PUT kept the prices');
  const png = st.objects.get(withImage[0].imageKeys[0]);
  assert.ok(png.equals(makePng()), 'stored bytes are the generated PNG');
  assert.ok(out.length > 0 && out.every((l) => l.startsWith('[seed] ')));
  // every API call carries the origin of the app (CORS rules are exercised); the storage call too
  assert.ok(st.log.every((c) => c.origin === APP_ORIGIN), 'Origin header on every call');
  assert.ok(st.log.some((c) => c.path === '/_local/upload'));
});

test('seed: a second run on the same data creates nothing', async () => {
  const api = fakeApi(NOW);
  await runSeed(api, NOW);
  const before = JSON.stringify([...api.st.events.entries()]);
  const reqBefore = JSON.stringify([...api.st.requests.entries()]);
  api.st.log.length = 0;
  const later = new Date(NOW.getTime() + 3 * DAY); // other dates: matching is by title, not by date
  const { result } = await runSeed(api, later);
  assert.equal(result.created, 0);
  assert.equal(JSON.stringify([...api.st.events.entries()]), before);
  assert.equal(JSON.stringify([...api.st.requests.entries()]), reqBefore);
  const writes = api.st.log.filter((c) => c.method !== 'GET' && !['/users'].includes(c.path));
  assert.deepEqual(writes, [], `unexpected writes: ${JSON.stringify(writes)}`);
  assert.equal(api.st.uploads.length, 1);
});

test('seed: partly existing data: missing events and the missing image are added, nothing else', async () => {
  const api = fakeApi(NOW);
  await runSeed(api, NOW);
  const gone = [...api.st.events.values()].filter((e) => ['Warehouse Nights', 'Weinabend auf der Terrasse'].includes(e.title));
  for (const e of gone) api.st.events.delete(e.id);
  const withImg = [...api.st.events.values()].find((e) => e.title === IMAGE_EVENT_TITLE);
  withImg.imageKeys = []; // the event exists without its image
  const { result } = await runSeed(api, NOW);
  assert.equal(result.created, 2);
  assert.equal(api.st.events.size, 12);
  assert.equal(result.image, 'added');
  assert.equal([...api.st.events.values()].find((e) => e.title === IMAGE_EVENT_TITLE).imageKeys.length, 1);
});

test('seed: a decided applicant request, a pending organizer request and a deleted image event are handled', async () => {
  const api = fakeApi(NOW, {
    profiles: ['sub-visitor'],
    requests: [['sub-applicant', { userId: 'sub-applicant', status: 'rejected' }], ['sub-organizer', { userId: 'sub-organizer', status: 'pending' }]],
  });
  await runSeed(api, NOW);
  assert.equal(api.st.requests.get('sub-applicant').status, 'rejected', 'a person decided: left as it is');
  assert.equal(api.st.requests.get('sub-organizer').status, 'approved', 'the pending request of the organizer is approved');
  // the admin deleted the image event in the meantime: it is not recreated and gets no image
  const img = [...api.st.events.values()].find((e) => e.title === IMAGE_EVENT_TITLE);
  img.status = 'deleted';
  img.imageKeys = [];
  const { result } = await runSeed(api, NOW);
  assert.equal(result.created, 0);
  assert.equal(result.image, 'skipped');
  // an approved applicant (creator) is left alone too
  api.st.creators.add('sub-applicant');
  api.st.requests.set('sub-applicant', { userId: 'sub-applicant', status: 'approved' });
  await runSeed(api, NOW);
  assert.equal(api.st.requests.get('sub-applicant').status, 'approved');
});

test('seed: events are found across several pages of GET /me/events', async () => {
  const api = fakeApi(NOW, { pageSize: 3 });
  await runSeed(api, NOW);
  const { result } = await runSeed(api, NOW);
  assert.equal(result.created, 0);
  assert.equal(api.st.events.size, 12);
});

test('seed: a failure names the step with status and code, and stops', async () => {
  const api = fakeApi(NOW, { failOn: { method: 'POST', test: /^\/events$/, status: 403, code: 'FORBIDDEN' } });
  await assert.rejects(runSeed(api, NOW), (e) => {
    assert.ok(e instanceof SeedError);
    assert.match(e.message, /seed failed at step "create event "[^"]+""/);
    assert.match(e.message, /HTTP 403 FORBIDDEN/);
    return true;
  });
  const api2 = fakeApi(NOW, { failOn: { method: 'POST', test: /^\/users$/, status: 500, code: 'INTERNAL' } });
  await assert.rejects(runSeed(api2, NOW), /step "profile \w+": unexpected answer: HTTP 500 INTERNAL/);
  const api3 = fakeApi(NOW, { failOn: { method: 'POST', test: /\/approve$/, status: 404, code: 'USER_NOT_FOUND' } });
  await assert.rejects(runSeed(api3, NOW), /step "approve organizer".*HTTP 404 USER_NOT_FOUND/);
  const api4 = fakeApi(NOW);
  await assert.rejects(runSeed(api4, NOW, { loginImpl: async () => { throw new LoginError('login rejected (user or password not accepted)'); } }), /step "sign in \w+": login rejected/);
  const api5 = fakeApi(NOW);
  await assert.rejects(runSeed(api5, NOW, { fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } }), /HTTP no answer ECONNREFUSED/);
});

test('seed: no password and no token in the output or in an error', async () => {
  const secrets = [...Object.values(PASSWORDS), 'tok-'];
  const api = fakeApi(NOW);
  const { out } = await runSeed(api, NOW);
  for (const line of out) for (const s of secrets) assert.ok(!line.includes(s), `output leaks ${s}`);
  const bad = fakeApi(NOW, { failOn: { method: 'POST', test: /^\/uploads$/, status: 500, code: 'INTERNAL' } });
  const out2 = [];
  await assert.rejects(
    seed({ proxyUrl: PROXY, appOrigin: APP_ORIGIN, userClientId: 'user-client', adminClientId: 'admin-client', logins: LOGINS, log: (m) => out2.push(m), fetchImpl: bad.fetchImpl, loginImpl: makeLogin(), now: () => NOW }),
    (e) => {
      for (const s of secrets) assert.ok(!e.message.includes(s) && !String(e.stack).includes(s), `error leaks ${s}`);
      assert.match(e.message, /step "image upload"/);
      return true;
    },
  );
  for (const line of out2) for (const s of secrets) assert.ok(!line.includes(s));
});
