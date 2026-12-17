// AC-4 (tokens), AC-5 (no spoofing) and AC-6 (CORS) against the running local app, through the proxy.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadEnv, request, loginAs, apiLogSize, waitLogGrowth, sleep,
} from './env.mjs';

const env = loadEnv();
const tokens = {};
before(async () => {
  for (const role of ['visitor', 'organizer', 'admin']) tokens[role] = (await loginAs(env, role)).idToken;
});

const flip = (c) => (c === 'A' ? 'B' : 'A');
// Signature changed (first character): the token is no longer valid.
function badSignature(jwt) {
  const [h, p, s] = jwt.split('.');
  return `${h}.${p}.${flip(s[0])}${s.slice(1)}`;
}
// Payload changed (one character in the middle): the signature no longer fits.
function badPayload(jwt) {
  const [h, p, s] = jwt.split('.');
  const i = Math.floor(p.length / 2);
  return `${h}.${p.slice(0, i)}${flip(p[i])}${p.slice(i + 1)}.${s}`;
}

const USER_ROUTES = [['GET', '/me'], ['GET', '/me/events'], ['POST', '/events'], ['POST', '/uploads']];
const ADMIN_ROUTES = [['GET', '/admin/me'], ['GET', '/admin/organizer-requests'], ['DELETE', '/admin/events/none']];

// The gateway's own 401 has {"message":"Unauthorized"}; our API answers {"error":{...}}.
function assertGateway401(res, what) {
  assert.equal(res.status, 401, `${what}: expected 401, got ${res.status}`);
  const j = res.json();
  assert.equal(j?.message, 'Unauthorized', `${what}: the 401 is not the gateway's`);
  assert.equal(j?.error, undefined, `${what}: the 401 comes from our API`);
}

test('AC-4 missing, manipulated and other pool tokens get the gateway 401 and our API is not called', async (t) => {
  // Control: a valid request must show up in the API log, otherwise "not called" cannot be checked this way.
  const s0 = apiLogSize(env);
  const ok = await request(env, 'GET', '/me', { token: tokens.visitor });
  assert.equal(ok.status, 200, 'valid visitor token on /me');
  const logsRequests = await waitLogGrowth(env, s0);
  if (!logsRequests) t.diagnostic('the API log has no request lines: "API not called" rests on the offline proxy tests');
  await sleep(300);

  const before = apiLogSize(env);
  const cases = [];
  for (const [m, p] of USER_ROUTES) {
    cases.push([m, p, 'missing token', undefined]);
    cases.push([m, p, 'manipulated signature', badSignature(tokens.visitor)]);
    cases.push([m, p, 'manipulated payload', badPayload(tokens.visitor)]);
    cases.push([m, p, 'admin pool token', tokens.admin]);
  }
  for (const [m, p] of ADMIN_ROUTES) {
    cases.push([m, p, 'missing token', undefined]);
    cases.push([m, p, 'manipulated signature', badSignature(tokens.admin)]);
    cases.push([m, p, 'manipulated payload', badPayload(tokens.admin)]);
    cases.push([m, p, 'user pool token (visitor)', tokens.visitor]);
    cases.push([m, p, 'user pool token (organizer)', tokens.organizer]);
  }
  for (const [m, p, what, token] of cases) {
    const res = await request(env, m, p, { token, body: m === 'POST' ? {} : undefined });
    assertGateway401(res, `${m} ${p} with ${what}`);
  }
  if (logsRequests) {
    await sleep(500);
    assert.equal(apiLogSize(env), before, `the API log grew during ${cases.length} rejected requests: our API was called`);
  }
  t.diagnostic(`${cases.length} rejected requests; API log request lines ${logsRequests ? 'compared' : 'not available'}`);
});

test('AC-4 valid tokens reach the API; the organizer is a creator', async () => {
  const me = await request(env, 'GET', '/me', { token: tokens.visitor });
  assert.equal(me.status, 200);
  assert.ok(!(me.json()?.groups ?? []).includes('creator'), 'the visitor must not be a creator');
  const meOrg = await request(env, 'GET', '/me', { token: tokens.organizer });
  assert.equal(meOrg.status, 200);
  assert.ok((meOrg.json()?.groups ?? []).includes('creator'), 'the group creator of the organizer is not recognised by /me');
  const mine = await request(env, 'GET', '/me/events?limit=5', { token: tokens.organizer });
  assert.equal(mine.status, 200, 'the organizer cannot read /me/events (creator group not recognised)');
  assert.ok(Array.isArray(mine.json()?.items), '/me/events has no items');
  const visitorMine = await request(env, 'GET', '/me/events', { token: tokens.visitor });
  assert.equal(visitorMine.status, 403, 'a visitor must not read /me/events');
  const adm = await request(env, 'GET', '/admin/me', { token: tokens.admin });
  assert.equal(adm.status, 200, 'admin token on /admin/me');
  const admOnUser = await request(env, 'GET', '/admin/me', { token: tokens.visitor });
  assert.equal(admOnUser.status, 401, 'user pool token on /admin/me');
});

function spoofContext(groups, iss) {
  const ctx = { authorizer: { jwt: { claims: { sub: 'spoofed-sub', iss, 'cognito:groups': groups } } } };
  const full = { ...ctx, requestContext: ctx };
  return JSON.stringify(full);
}

test('AC-5 an own x-amzn-request-context header changes nothing', async () => {
  const adminIss = `https://127.0.0.1:${env.emulatorPort}/${env.ids.adminPool}`;
  const userIss = `https://127.0.0.1:${env.emulatorPort}/${env.ids.userPool}`;

  // protected admin route without token: the gateway says 401, the spoofed admin context is never read
  const adm = await request(env, 'GET', '/admin/me', { headers: { 'x-amzn-request-context': spoofContext('[admin]', adminIss) } });
  assertGateway401(adm, 'GET /admin/me with a spoofed admin context and no token');

  // protected route with a visitor token and a spoofed creator context: the visitor stays a visitor
  const up = await request(env, 'POST', '/uploads', {
    token: tokens.visitor, body: { contentType: 'image/png', size: 100 },
    headers: { 'x-amzn-request-context': spoofContext('[creator]', userIss) },
  });
  assert.equal(up.status, 403, `POST /uploads with a visitor token and a spoofed creator context: expected 403, got ${up.status}`);
  const me = await request(env, 'GET', '/me', { token: tokens.visitor, headers: { 'x-amzn-request-context': spoofContext('[creator]', userIss) } });
  assert.equal(me.status, 200);
  const j = me.json();
  assert.ok(!(j?.groups ?? []).includes('creator'), 'the spoofed group reached our API');
  assert.notEqual(j?.sub, 'spoofed-sub', 'the spoofed subject reached our API');

  // control: the real organizer token may presign an upload
  const ok = await request(env, 'POST', '/uploads', { token: tokens.organizer, body: { contentType: 'image/png', size: 100 } });
  assert.equal(ok.status, 200, 'the organizer must be allowed to presign an upload');

  // public routes: same result with and without the spoofed header
  for (const p of ['/health', `/events?lat=47.66&lng=9.17&radiusKm=50&limit=5`]) {
    const plain = await request(env, 'GET', p);
    const spoofed = await request(env, 'GET', p, { headers: { 'x-amzn-request-context': spoofContext('[admin]', adminIss) } });
    assert.equal(plain.status, 200, `GET ${p}`);
    assert.equal(spoofed.status, plain.status, `GET ${p}: the spoofed header changed the status`);
    assert.equal(spoofed.text, plain.text, `GET ${p}: the spoofed header changed the answer`);
  }
  // a spoofed header on a public route must not give protected data: the same context rule applies to a protected path without token
  const prot = await request(env, 'GET', '/me/events', { headers: { 'x-amzn-request-context': spoofContext('[creator]', userIss) } });
  assertGateway401(prot, 'GET /me/events with a spoofed creator context and no token');
});

// ---------- AC-6 ----------

async function preflight(path, method, origin) {
  return request(env, 'OPTIONS', path, {
    origin,
    headers: { 'access-control-request-method': method, 'access-control-request-headers': 'authorization,content-type' },
  });
}

test('AC-6 preflight from the app origin succeeds on /me, POST /events and /admin/me', async () => {
  for (const [method, path] of [['GET', '/me'], ['POST', '/events'], ['GET', '/admin/me'], ['POST', '/uploads'], ['GET', '/events']]) {
    const res = await preflight(path, method, env.appOrigin);
    assert.ok(res.status >= 200 && res.status < 300, `preflight ${method} ${path}: status ${res.status}`);
    assert.equal(res.headers['access-control-allow-origin'], env.appOrigin, `preflight ${method} ${path}: allow-origin`);
    const methods = String(res.headers['access-control-allow-methods'] ?? '').toUpperCase();
    assert.ok(methods.includes(method) || methods.includes('*'), `preflight ${method} ${path}: allow-methods "${methods}"`);
    const hdrs = String(res.headers['access-control-allow-headers'] ?? '').toLowerCase();
    assert.ok(hdrs.includes('authorization') || hdrs.includes('*'), `preflight ${method} ${path}: allow-headers "${hdrs}"`);
  }
});

// feature 002 T-25: the explicit `OPTIONS /admin/{proxy+}` route must answer admin preflights with 2xx.
test('AC-6 preflight from the app origin succeeds on all admin routes; GET /admin/me without token stays 401', async () => {
  for (const [method, path] of [['GET', '/admin/me'], ['GET', '/admin/organizer-requests'], ['DELETE', '/admin/events/none']]) {
    const res = await preflight(path, method, env.appOrigin);
    assert.ok(res.status >= 200 && res.status < 300, `preflight ${method} ${path}: status ${res.status}`);
    assert.equal(res.headers['access-control-allow-origin'], env.appOrigin, `preflight ${method} ${path}: allow-origin`);
    const methods = String(res.headers['access-control-allow-methods'] ?? '').toUpperCase();
    assert.ok(methods.includes(method) || methods.includes('*'), `preflight ${method} ${path}: allow-methods "${methods}"`);
    const hdrs = String(res.headers['access-control-allow-headers'] ?? '').toLowerCase();
    assert.ok(hdrs.includes('authorization') || hdrs.includes('*'), `preflight ${method} ${path}: allow-headers "${hdrs}"`);
  }
  const bare = await request(env, 'GET', '/admin/me');
  assertGateway401(bare, 'GET /admin/me without token');
});

test('AC-6 the actual requests carry the CORS header for the app origin', async () => {
  const pub = await request(env, 'GET', '/health');
  assert.equal(pub.headers['access-control-allow-origin'], env.appOrigin);
  const prot = await request(env, 'GET', '/me', { token: tokens.visitor });
  assert.equal(prot.status, 200);
  assert.equal(prot.headers['access-control-allow-origin'], env.appOrigin);
  const denied = await request(env, 'GET', '/me');
  assert.equal(denied.status, 401);
  assert.equal(denied.headers['access-control-allow-origin'], env.appOrigin, 'the browser must be able to read a 401');
});

test('AC-6 another origin gets no CORS permission (API, token endpoint, upload path)', async () => {
  const foreign = ['https://evil.example', 'http://localhost:8082', 'http://localhost:8081.evil.example', 'null'];
  for (const origin of foreign) {
    for (const [method, path] of [['GET', '/me'], ['POST', '/events'], ['GET', '/admin/me'], ['POST', '/oauth2/token'], ['POST', '/_local/upload']]) {
      const res = await preflight(path, method, origin);
      assert.equal(res.headers['access-control-allow-origin'], undefined, `preflight ${method} ${path} from ${origin} got an allow-origin header`);
      assert.equal(res.headers['access-control-allow-credentials'], undefined, `preflight ${method} ${path} from ${origin} allows credentials`);
    }
    const act = await request(env, 'GET', '/health', { origin });
    assert.equal(act.headers['access-control-allow-origin'], undefined, `GET /health from ${origin} got an allow-origin header`);
    const prot = await request(env, 'GET', '/me', { origin, token: tokens.visitor });
    assert.equal(prot.headers['access-control-allow-origin'], undefined, `GET /me from ${origin} got an allow-origin header`);
    const tok = await request(env, 'POST', '/oauth2/token', { origin, body: 'grant_type=none', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(tok.headers['access-control-allow-origin'], undefined, `POST /oauth2/token from ${origin} got an allow-origin header`);
  }
  const noOrigin = await request(env, 'GET', '/health', { origin: null });
  assert.equal(noOrigin.headers['access-control-allow-origin'], undefined, 'no Origin header, but an allow-origin header came back');
});

test('AC-6 token endpoint and upload path answer the app origin', async () => {
  for (const [method, path] of [['POST', '/oauth2/token'], ['POST', '/_local/upload']]) {
    const res = await preflight(path, method, env.appOrigin);
    assert.equal(res.status, 204, `preflight ${method} ${path}: status ${res.status}`);
    assert.equal(res.headers['access-control-allow-origin'], env.appOrigin, `preflight ${method} ${path}: allow-origin`);
  }
});

// ---------- T-13: Authorization scheme and canonical paths ----------

test('AC-5 a signed-looking Authorization header is not a token: GET /me gets the gateway 401', async () => {
  const signed = 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260101/eu-central-1/s3/aws4_request, SignedHeaders=host;x-amz-date, Signature=0000';
  for (const value of [signed, `Basic ${Buffer.from('a:b').toString('base64')}`]) {
    const res = await request(env, 'GET', '/me', { headers: { authorization: value } });
    assertGateway401(res, `GET /me with Authorization "${value.split(' ')[0]}"`);
  }
  const bearerLower = await request(env, 'GET', '/me', { headers: { authorization: `bearer ${tokens.visitor}` } });
  assert.equal(bearerLower.status, 200, 'the Bearer scheme is case-insensitive');
});

test('AC-5 non-canonical paths get a 400 from the proxy; encoded characters in an ID still pass', async () => {
  for (const p of ['//events', '/events//x', '/events/../me', '/events/%2e%2e/me', '/events/a%2Fb', '/events/a%5Cb', '/events/a%zz']) {
    for (const method of ['GET', 'OPTIONS']) {
      const res = await request(env, method, p, { token: tokens.visitor, headers: method === 'OPTIONS' ? { 'access-control-request-method': 'GET' } : {} });
      assert.equal(res.status, 400, `${method} ${p}: expected 400, got ${res.status}`);
    }
  }
  const encoded = await request(env, 'GET', '/events/a%20b');
  // Our API may answer 400/404 for an ID like this; what counts is that the proxy neither refused it nor failed the context match.
  assert.notEqual(encoded.status, 502, 'GET /events/a%20b: context mismatch (502)');
  assert.ok(encoded.json()?.error, `GET /events/a%20b: the answer is not from our API: ${encoded.text.slice(0, 100)}`);
  const plain = await request(env, 'GET', '/health?next=//a/../b');
  assert.equal(plain.status, 200, 'the query string is not judged');
});
