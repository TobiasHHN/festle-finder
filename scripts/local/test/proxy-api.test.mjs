import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createProxy, loadConfig, convertGroupsText, convertContext, encodeHeaderJson, buildContextHeader,
  isAllowedHost, isLoopbackHostname, assertLoopbackUrl, gatewayRequestOptions, apiRequestOptions, mergeResponseHeaders,
  isBearerAuthorization, nonCanonicalReason, contextMatchesRequest,
} from '../proxy.mjs';

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const close = (server) => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); });

// With `req` the context carries the request's method and path, as the real gateway does.
function ctxFor(groups, req) {
  const claims = { sub: 'u1', iss: 'https://127.0.0.1:1/pool' };
  if (groups !== undefined) claims['cognito:groups'] = groups;
  const ctx = { accountId: '000000000000', authorizer: { jwt: { claims } } };
  if (req) ctx.http = { method: req.method, path: req.url.split('?')[0] };
  return ctx;
}

let gwCalls, apiCalls, gwHandler, gwServer, apiServer, proxy, proxyPort, gwPort, apiPort;

function collect(req) {
  return new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
}

before(async () => {
  gwServer = http.createServer((req, res) => {
    gwCalls.push({ method: req.method, url: req.url, headers: req.headers });
    gwHandler(req, res);
  });
  apiServer = http.createServer(async (req, res) => {
    const body = await collect(req);
    apiCalls.push({ method: req.method, url: req.url, headers: req.headers, body: body.toString() });
    res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': 'http://evil', connection: 'close', vary: 'Accept' });
    res.end(req.method === 'HEAD' ? undefined : 'api-ok');
  });
  gwPort = await listen(gwServer);
  apiPort = await listen(apiServer);
  proxy = createProxy({
    gatewayUrl: new URL(`http://127.0.0.1:${gwPort}`),
    apiUrl: new URL(`http://127.0.0.1:${apiPort}`),
  });
  proxyPort = await listen(proxy);
});

after(async () => { await close(proxy); await close(gwServer); await close(apiServer); });

beforeEach(() => {
  gwCalls = [];
  apiCalls = [];
  gwHandler = (req, res) => {
    res.writeHead(200, { 'x-local-context': '1', 'content-type': 'application/json', 'access-control-allow-origin': 'http://localhost:8081', vary: 'Origin' });
    res.end(JSON.stringify(ctxFor('["creator"]', req)));
  };
});

function call({ method = 'GET', path = '/events', headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (host !== undefined) h.host = host;
    const r = http.request({ host: '127.0.0.1', port: proxyPort, method, path, headers: h, agent: false }, (res) => {
      collect(res).then((b) => resolve({ status: res.statusCode, headers: res.headers, body: b.toString() }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

const sentContext = () => JSON.parse(apiCalls[0].headers['x-amzn-request-context']);

test('allowed call reaches the API with context, marker hidden, gateway CORS added', async () => {
  const r = await call({ headers: { authorization: 'Bearer t', origin: 'http://localhost:8081' } });
  assert.equal(r.status, 200);
  assert.equal(r.body, 'api-ok');
  assert.equal(r.headers['x-local-context'], undefined);
  assert.equal(r.headers['access-control-allow-origin'], 'http://localhost:8081');
  assert.equal(r.headers['vary'], 'Accept, Origin');
  assert.equal(gwCalls[0].headers.authorization, 'Bearer t');
  assert.equal(gwCalls[0].headers.origin, 'http://localhost:8081');
  assert.equal(sentContext().authorizer.jwt.claims['cognito:groups'], '[creator]');
});

test('401 from the gateway is passed on, API not called, body not read', async () => {
  gwHandler = (req, res) => { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"message":"Unauthorized"}'); };
  const r = await call({ method: 'POST', path: '/events', body: 'x'.repeat(1000), headers: { 'content-type': 'text/plain' } });
  assert.equal(r.status, 401);
  assert.equal(r.body, '{"message":"Unauthorized"}');
  assert.equal(apiCalls.length, 0);
  assert.equal(gwCalls[0].headers['content-type'], undefined);
});

test('POST body is streamed to the API after the gateway agreed, gateway gets none', async () => {
  const r = await call({ method: 'POST', path: '/events', body: '{"a":1}', headers: { 'content-type': 'application/json' } });
  assert.equal(r.status, 200);
  assert.equal(apiCalls[0].body, '{"a":1}');
  assert.equal(apiCalls[0].headers['content-type'], 'application/json');
  assert.ok([undefined, '0'].includes(gwCalls[0].headers['content-length']));
});

test('spoofed context header is dropped on a public route (gateway context wins)', async () => {
  await call({ path: '/events', headers: { 'x-amzn-request-context': JSON.stringify(ctxFor('["admin"]')) } });
  assert.equal(apiCalls.length, 1);
  assert.equal(sentContext().authorizer.jwt.claims['cognito:groups'], '[creator]');
  assert.equal(gwCalls[0].headers['x-amzn-request-context'], undefined);
});

test('spoofed context header on a protected route with 401 never reaches the API', async () => {
  gwHandler = (req, res) => { res.writeHead(401); res.end(); };
  const r = await call({ path: '/me', headers: { 'x-amzn-request-context': JSON.stringify(ctxFor('["admin"]')) } });
  assert.equal(r.status, 401);
  assert.equal(apiCalls.length, 0);
});

test('gateway down gives 502 without an API call', async () => {
  const dead = http.createServer();
  const p = await listen(dead);
  await close(dead);
  const px = createProxy({ gatewayUrl: new URL(`http://127.0.0.1:${p}`), apiUrl: new URL(`http://127.0.0.1:${apiPort}`) });
  const port = await listen(px);
  const status = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/events', agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  });
  await close(px);
  assert.equal(status, 502);
  assert.equal(apiCalls.length, 0);
});

test('API down gives 502', async () => {
  const dead = http.createServer();
  const p = await listen(dead);
  await close(dead);
  const px = createProxy({ gatewayUrl: new URL(`http://127.0.0.1:${gwPort}`), apiUrl: new URL(`http://127.0.0.1:${p}`) });
  const port = await listen(px);
  const status = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/events', agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  });
  await close(px);
  assert.equal(status, 502);
});

test('200 without marker is passed on, API not called', async () => {
  gwHandler = (req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('hello'); };
  const r = await call();
  assert.equal(r.status, 200);
  assert.equal(r.body, 'hello');
  assert.equal(apiCalls.length, 0);
});

test('marker with a status other than 200 does not count', async () => {
  gwHandler = (req, res) => { res.writeHead(403, { 'x-local-context': '1' }); res.end('no'); };
  const r = await call();
  assert.equal(r.status, 403);
  assert.equal(r.headers['x-local-context'], undefined);
  assert.equal(apiCalls.length, 0);
});

test('group text: one, several, none', async () => {
  gwHandler = (req, res) => { res.writeHead(200, { 'x-local-context': '1' }); res.end(JSON.stringify(ctxFor('["a","b"]', req))); };
  await call();
  assert.equal(sentContext().authorizer.jwt.claims['cognito:groups'], '[a b]');
  apiCalls = [];
  gwHandler = (req, res) => { res.writeHead(200, { 'x-local-context': '1' }); res.end(JSON.stringify(ctxFor(undefined, req))); };
  await call();
  assert.ok(!('cognito:groups' in sentContext().authorizer.jwt.claims));
});

test('non-ASCII claims are escaped in the header value', async () => {
  gwHandler = (req, res) => {
    const ctx = ctxFor('["creator"]', req);
    ctx.authorizer.jwt.claims.name = 'Jörg 😀';
    res.writeHead(200, { 'x-local-context': '1' });
    res.end(JSON.stringify(ctx));
  };
  const r = await call();
  assert.equal(r.status, 200);
  const raw = apiCalls[0].headers['x-amzn-request-context'];
  assert.match(raw, /^[\x20-\x7e]+$/);
  assert.equal(JSON.parse(raw).authorizer.jwt.claims.name, 'Jörg 😀');
});

test('foreign Host is rejected before any upstream call', async () => {
  const r = await call({ host: 'evil.example:' + proxyPort });
  assert.equal(r.status, 403);
  assert.equal(gwCalls.length, 0);
  const r2 = await call({ host: 'localhost:1' });
  assert.equal(r2.status, 403);
  const ok = await call({ host: `localhost:${proxyPort}` });
  assert.equal(ok.status, 200);
});

test('OPTIONS is answered by the gateway alone', async () => {
  gwHandler = (req, res) => { res.writeHead(204, { 'access-control-allow-origin': 'http://localhost:8081', 'access-control-allow-methods': 'GET' }); res.end(); };
  const r = await call({ method: 'OPTIONS', path: '/events', headers: { origin: 'http://localhost:8081', 'access-control-request-method': 'GET' } });
  assert.equal(r.status, 204);
  assert.equal(r.headers['access-control-allow-origin'], 'http://localhost:8081');
  assert.equal(apiCalls.length, 0);
});

test('a preflight the gateway answered with 401 is passed on unchanged (no workaround, feature 002 T-25)', async () => {
  gwHandler = (req, res) => {
    const h = req.headers.origin === 'http://localhost:8081' ? { 'access-control-allow-origin': 'http://localhost:8081', 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'Authorization' } : {};
    res.writeHead(401, { 'content-type': 'application/json', ...h });
    res.end('{"message":"Unauthorized"}');
  };
  const pre = { 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' };
  const ok = await call({ method: 'OPTIONS', path: '/admin/me', headers: { origin: 'http://localhost:8081', ...pre } });
  assert.equal(ok.status, 401);
  assert.equal(ok.headers['access-control-allow-headers'], 'Authorization');
  assert.equal(JSON.parse(ok.body).message, 'Unauthorized');
  const foreign = await call({ method: 'OPTIONS', path: '/admin/me', headers: { origin: 'http://evil.example', ...pre } });
  assert.equal(foreign.status, 401);
  assert.equal(foreign.headers['access-control-allow-origin'], undefined);
  const plain = await call({ method: 'GET', path: '/admin/me', headers: { origin: 'http://localhost:8081' } });
  assert.equal(plain.status, 401, 'a real GET with a 401 stays 401');
  assert.equal(apiCalls.length, 0);
});

test('OPTIONS answered with the marker never leaks the context', async () => {
  const r = await call({ method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.body, '');
  assert.equal(r.headers['x-local-context'], undefined);
  assert.equal(apiCalls.length, 0);
});

test('raw path and query are identical for both calls', async () => {
  const path = '/events/a%20b/%7E?x=1&y=%20z&x=2';
  await call({ path });
  assert.equal(gwCalls[0].url, path);
  assert.equal(apiCalls[0].url, path);
});

test('HEAD on an API path gives 405 without calling gateway or API', async () => {
  const r = await call({ method: 'HEAD', path: '/events' });
  assert.equal(r.status, 405);
  assert.equal(r.body, '');
  assert.equal(gwCalls.length, 0);
  assert.equal(apiCalls.length, 0);
});

test('hop-by-hop headers are not forwarded', async () => {
  await call({ headers: { 'keep-alive': 'timeout=5', te: 'trailers', 'proxy-authorization': 'x', connection: 'close, x-custom', 'x-custom': '1' } });
  const h = apiCalls[0].headers;
  assert.equal(h['keep-alive'], undefined);
  assert.equal(h['te'], undefined);
  assert.equal(h['proxy-authorization'], undefined);
  assert.equal(h['x-custom'], undefined);
});

test('aborted request does not crash the process', async () => {
  gwHandler = (req, res) => setTimeout(() => { res.writeHead(200, { 'x-local-context': '1' }); res.end(JSON.stringify(ctxFor('["creator"]', req))); }, 100);
  await new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: proxyPort, method: 'POST', path: '/events', agent: false });
    r.on('error', () => resolve());
    r.write('partial');
    setTimeout(() => { r.destroy(); resolve(); }, 20);
  });
  await new Promise((r) => setTimeout(r, 300));
  const ok = await call();
  assert.equal(ok.status, 200);
});

test('malformed context from the gateway gives 502', async () => {
  gwHandler = (req, res) => { res.writeHead(200, { 'x-local-context': '1' }); res.end('not json'); };
  const r = await call();
  assert.equal(r.status, 502);
  assert.equal(apiCalls.length, 0);
});

// ---------- pure functions ----------

test('convertGroupsText', () => {
  assert.equal(convertGroupsText('["creator"]'), '[creator]');
  assert.equal(convertGroupsText('["a","b"]'), '[a b]');
  assert.equal(convertGroupsText('[]'), '[]');
  assert.equal(convertGroupsText('plain'), 'plain');
  assert.equal(convertGroupsText(undefined), undefined);
});

test('convertContext does not modify its input', () => {
  const c = ctxFor('["x"]');
  convertContext(c);
  assert.equal(c.authorizer.jwt.claims['cognito:groups'], '["x"]');
});

test('encodeHeaderJson and buildContextHeader', () => {
  assert.equal(encodeHeaderJson({ a: 'é' }), '{"a":"\\u00e9"}');
  assert.equal(buildContextHeader(JSON.stringify(ctxFor('["c"]'))).includes('[c]'), true);
});

test('isAllowedHost and loopback checks', () => {
  assert.ok(isAllowedHost('localhost:8082', 8082));
  assert.ok(isAllowedHost('127.0.0.1:8082', 8082));
  assert.ok(!isAllowedHost('localhost', 8082));
  assert.ok(!isAllowedHost('example.com:8082', 8082));
  assert.ok(!isAllowedHost(undefined, 8082));
  assert.ok(isLoopbackHostname('127.0.0.1') && isLoopbackHostname('[::1]') && isLoopbackHostname('localhost'));
  assert.ok(!isLoopbackHostname('192.168.1.5') && !isLoopbackHostname('example.com') && !isLoopbackHostname('0.0.0.0'));
  assert.throws(() => assertLoopbackUrl('X', 'http://10.0.0.1:1'), /loopback/);
});

test('loadConfig refuses non-loopback addresses and missing settings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-cfg-'));
  const creds = path.join(dir, 'credentials');
  const ca = path.join(dir, 'ca.pem');
  fs.writeFileSync(creds, '[default]\naws_access_key_id = AK\naws_secret_access_key = SK\n');
  fs.writeFileSync(ca, 'pem');
  const base = {
    EMU_ENDPOINT: 'https://127.0.0.1:9297', GATEWAY_URL: 'http://127.0.0.1:1', API_URL: 'http://127.0.0.1:2',
    IMAGE_BUCKET: 'my-bucket', EMU_CREDENTIALS_FILE: creds, AWS_REGION: 'eu-central-1', EMU_CA_FILE: ca,
  };
  try {
    const c = loadConfig(base);
    assert.equal(c.port, 8082);
    assert.equal(c.bucket, 'my-bucket');
    assert.equal(c.credentials.accessKeyId, 'AK');
    assert.ok(c.ca);
    assert.throws(() => loadConfig({ ...base, EMU_ENDPOINT: 'https://example.com' }), /EMU_ENDPOINT/);
    assert.throws(() => loadConfig({ ...base, GATEWAY_URL: 'https://192.168.0.2:1' }), /GATEWAY_URL/);
    assert.throws(() => loadConfig({ ...base, API_URL: 'http://example.com' }), /API_URL/);
    assert.throws(() => loadConfig({ ...base, API_URL: '' }), /API_URL/);
    for (const n of ['IMAGE_BUCKET', 'EMU_CREDENTIALS_FILE', 'AWS_REGION', 'EMU_CA_FILE']) {
      assert.throws(() => loadConfig({ ...base, [n]: '' }), new RegExp(n));
    }
    assert.throws(() => loadConfig({ ...base, IMAGE_BUCKET: '../x' }), /IMAGE_BUCKET/);
    // https emulator needs the CA even when the gateway is plain http
    assert.throws(() => loadConfig({ ...base, EMU_CA_FILE: path.join(dir, 'missing.pem') }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('https gateway request passes the CA and keeps verification on', () => {
  const ca = Buffer.from('pem');
  const o = gatewayRequestOptions({ gatewayUrl: new URL('https://127.0.0.1:9300'), ca }, { method: 'GET', url: '/x', headers: {} });
  assert.equal(o.ca, ca);
  assert.equal(o.rejectUnauthorized, undefined);
});

test('the gateway sees the preflight request headers, so that it answers with allowed methods and headers', () => {
  const o = gatewayRequestOptions({ gatewayUrl: new URL('http://127.0.0.1:9300') }, {
    method: 'OPTIONS', url: '/me', headers: { origin: 'http://localhost:8081', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization,content-type', cookie: 'x=1' },
  });
  assert.equal(o.headers['access-control-request-method'], 'GET');
  assert.equal(o.headers['access-control-request-headers'], 'authorization,content-type');
  assert.equal(o.headers.cookie, undefined);
});

test('mergeResponseHeaders replaces API CORS with gateway CORS', () => {
  const h = mergeResponseHeaders({ 'access-control-allow-origin': '*', connection: 'close', vary: 'Accept' }, { 'access-control-allow-origin': 'http://o', vary: 'Origin' });
  assert.equal(h['access-control-allow-origin'], 'http://o');
  assert.equal(h['vary'], 'Accept, Origin');
  assert.equal(h['connection'], undefined);
});

// ---------- T-13: Authorization, canonical paths, context match ----------

test('Bearer Authorization (any case) is forwarded to the gateway and the API', async () => {
  for (const value of ['Bearer abc', 'bearer abc', 'BEARER abc']) {
    gwCalls = []; apiCalls = [];
    const r = await call({ path: '/me', headers: { authorization: value } });
    assert.equal(r.status, 200);
    assert.equal(gwCalls[0].headers.authorization, value);
    assert.equal(apiCalls[0].headers.authorization, value);
  }
});

test('a non-Bearer Authorization reaches neither gateway nor API', async () => {
  const signed = 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260101/eu-central-1/s3/aws4_request, SignedHeaders=host, Signature=abc';
  for (const value of [signed, 'Basic dXNlcjpwdw==', 'Bearerabc', 'Token abc']) {
    gwCalls = []; apiCalls = [];
    const r = await call({ path: '/events', headers: { authorization: value } });
    assert.equal(r.status, 200, value);
    assert.equal(gwCalls.length, 1);
    assert.equal(gwCalls[0].headers.authorization, undefined, `gateway got "${value}"`);
    assert.equal(apiCalls[0].headers.authorization, undefined, `API got "${value}"`);
  }
});

test('a protected route with a signed Authorization gets the gateway 401', async () => {
  gwHandler = (req, res) => {
    if (req.headers.authorization === undefined) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"message":"Unauthorized"}'); return; }
    res.writeHead(200, { 'x-local-context': '1' }); res.end(JSON.stringify(ctxFor('["admin"]', req)));
  };
  const r = await call({ path: '/me', headers: { authorization: 'AWS4-HMAC-SHA256 Credential=x' } });
  assert.equal(r.status, 401);
  assert.equal(apiCalls.length, 0);
});

test('isBearerAuthorization and apiRequestOptions', () => {
  assert.ok(isBearerAuthorization('Bearer x') && isBearerAuthorization('bEaReR x'));
  assert.ok(!isBearerAuthorization('Basic x') && !isBearerAuthorization('Bearer') && !isBearerAuthorization(undefined));
  const cfg = { apiUrl: new URL('http://127.0.0.1:1') };
  assert.equal(apiRequestOptions(cfg, { method: 'GET', url: '/x', headers: { authorization: 'AWS4-HMAC-SHA256 x' } }, '{}').headers.authorization, undefined);
  assert.equal(apiRequestOptions(cfg, { method: 'GET', url: '/x', headers: { authorization: 'Bearer x' } }, '{}').headers.authorization, 'Bearer x');
});

const BAD_PATHS = [
  ['//events', 'double slash at the start'],
  ['/events//x', 'double slash inside'],
  ['/events//', 'two trailing slashes'],
  ['/a/./b', 'dot segment'],
  ['/a/../b', 'dot-dot segment'],
  ['/.', 'dot at the end'],
  ['/..', 'dot-dot at the end'],
  ['/a/%2e/b', 'encoded dot'],
  ['/a/%2E%2e/b', 'encoded dot-dot'],
  ['/a/.%2e/b', 'half encoded dot-dot'],
  ['/a%2Fb', 'encoded slash'],
  ['/a%2fb', 'encoded slash, lower case'],
  ['/a%5Cb', 'encoded backslash'],
  ['/a\\b', 'literal backslash'],
  ['/a%zz', 'invalid percent-encoding'],
  ['/a%', 'lone percent'],
  ['/a%4', 'short percent'],
  ['/a/%ff', 'invalid UTF-8 escape'],
  ['http://example.com/events', 'absolute-form URL'],
  ['*', 'asterisk-form'],
  ['//events?x=1', 'double slash with query'],
];

test('non-canonical paths get 400 without any gateway or API call (also for OPTIONS)', async () => {
  for (const method of ['GET', 'POST', 'OPTIONS', 'DELETE']) {
    for (const [p, what] of BAD_PATHS) {
      gwCalls = []; apiCalls = [];
      const r = await call({ method, path: p, headers: { origin: 'http://localhost:8081' } });
      assert.equal(r.status, 400, `${method} ${p} (${what}): status ${r.status}`);
      assert.equal(JSON.parse(r.body).message.startsWith('Bad Request'), true, `${method} ${p}: not JSON`);
      assert.equal(r.headers['content-type'], 'application/json');
      assert.equal(gwCalls.length, 0, `${method} ${p} (${what}): gateway called`);
      assert.equal(apiCalls.length, 0, `${method} ${p} (${what}): API called`);
    }
  }
});

test('canonical paths still work: encoded characters in an ID, one trailing slash, root, query without judgement', async () => {
  for (const p of ['/events/a%20b', '/events/a%C3%A4', '/events/', '/', '/events/x?next=//a/../b%2F%zz', '/events/a.b', '/events/..x', '/events/a%2Eb']) {
    gwCalls = []; apiCalls = [];
    const r = await call({ path: p });
    assert.equal(r.status, 200, `${p}: ${r.status}`);
    assert.equal(gwCalls[0].url, p);
    assert.equal(apiCalls[0].url, p);
  }
});

test('nonCanonicalReason on its own', () => {
  assert.equal(nonCanonicalReason('/events/x?y=1'), null);
  assert.equal(nonCanonicalReason('/'), null);
  assert.equal(nonCanonicalReason('/events/'), null);
  assert.ok(nonCanonicalReason('events'), 'no leading slash (Node itself refuses such a request line)');
  assert.ok(nonCanonicalReason('//'));
  assert.ok(nonCanonicalReason(''));
  assert.ok(nonCanonicalReason(undefined));
});

test('a context for another method or path gives 502 without an API call', async () => {
  const cases = [
    ['other method', (req) => ({ method: req.method === 'GET' ? 'POST' : 'GET', path: req.url.split('?')[0] })],
    ['other path', (req) => ({ method: req.method, path: '/admin/me' })],
    ['no http part', () => undefined],
    ['path not a string', (req) => ({ method: req.method, path: 5 })],
    ['path invalid encoding', (req) => ({ method: req.method, path: '/events%zz' })],
  ];
  for (const [what, make] of cases) {
    apiCalls = [];
    gwHandler = (req, res) => {
      const ctx = ctxFor('["creator"]');
      const h = make(req);
      if (h) ctx.http = h;
      res.writeHead(200, { 'x-local-context': '1' });
      res.end(JSON.stringify(ctx));
    };
    const r = await call({ path: '/events' });
    assert.equal(r.status, 502, what);
    assert.equal(apiCalls.length, 0, what);
  }
});

test('context path matches when raw and decoded forms differ, and the query is ignored', async () => {
  for (const [reqPath, ctxPath] of [['/events/a%20b', '/events/a b'], ['/events/a%20b', '/events/a%20b'], ['/events/a%20b?x=1', '/events/a%20b'], ['/events/%C3%A4', '/events/\u00e4']]) {
    apiCalls = [];
    gwHandler = (req, res) => {
      const ctx = ctxFor('["creator"]');
      ctx.http = { method: req.method, path: ctxPath };
      res.writeHead(200, { 'x-local-context': '1' });
      res.end(JSON.stringify(ctx));
    };
    const r = await call({ path: reqPath });
    assert.equal(r.status, 200, `${reqPath} vs ${ctxPath}`);
    assert.equal(apiCalls.length, 1);
  }
  assert.ok(!contextMatchesRequest({ http: { method: 'GET', path: '/a' } }, { method: 'GET', url: '/b' }));
  assert.ok(!contextMatchesRequest({ http: { method: 'get', path: '/a' } }, { method: 'GET', url: '/a' }));
  assert.ok(!contextMatchesRequest({ http: { method: 'GET', path: '/events/A' } }, { method: 'GET', url: '/events/%2541' }), 'no second decoding');
  assert.ok(!contextMatchesRequest(null, { method: 'GET', url: '/a' }));
});
