import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { createProxy } from '../proxy.mjs';
import {
  parseCredentialsIni, parseImagePath, imageObjectPath, rewriteUploadBody, replaceOrigin, corsFor,
} from '../proxy-aws.mjs';
import { signRequest } from '../sigv4.mjs';

const APP = 'http://localhost:8081';
const BUCKET = 'img-bucket';
const CREDS = { accessKeyId: 'AKTEST', secretAccessKey: 'secret/test', sessionToken: 'sess' };

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const close = (server) => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); });
const collect = (s) => new Promise((r) => { const c = []; s.on('data', (d) => c.push(d)); s.on('end', () => r(Buffer.concat(c))); });

let emu, emuPort, emuOrigin, emuHandler, emuCalls;
let apiServer, apiHandler, gwServer;
let proxy, proxyPort;

before(async () => {
  emu = http.createServer(async (req, res) => {
    const body = await collect(req);
    emuCalls.push({ method: req.method, url: req.url, headers: req.headers, body });
    emuHandler(req, res, body);
  });
  emuPort = await listen(emu);
  emuOrigin = `http://127.0.0.1:${emuPort}`;
  gwServer = http.createServer((req, res) => {
    res.writeHead(200, { 'x-local-context': '1', 'content-type': 'application/json' });
    res.end(JSON.stringify({ http: { method: req.method, path: req.url.split('?')[0] }, authorizer: { jwt: { claims: {} } } }));
  });
  apiServer = http.createServer((req, res) => apiHandler(req, res));
  const gwPort = await listen(gwServer);
  const apiPort = await listen(apiServer);
  proxy = createProxy({
    emuUrl: new URL(emuOrigin),
    gatewayUrl: new URL(`http://127.0.0.1:${gwPort}`),
    apiUrl: new URL(`http://127.0.0.1:${apiPort}`),
    appOrigin: APP, bucket: BUCKET, region: 'eu-central-1', credentials: CREDS,
  });
  proxyPort = await listen(proxy);
});

after(async () => { await close(proxy); await close(emu); await close(gwServer); await close(apiServer); });

beforeEach(() => {
  emuCalls = [];
  emuHandler = (req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('emu'); };
  apiHandler = (req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('api'); };
});

function call({ method = 'GET', path = '/', headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (host !== undefined) h.host = host;
    const r = http.request({ host: '127.0.0.1', port: proxyPort, method, path, headers: h, agent: false }, (res) => {
      collect(res).then((b) => resolve({ status: res.statusCode, headers: res.headers, raw: b, body: b.toString() }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

// ---------- Cognito paths ----------

test('authorize: browser headers removed, Host is the emulator, Location rewritten (AC-8)', async () => {
  emuHandler = (req, res) => { res.writeHead(302, { location: `${emuOrigin}/login?client_id=c&state=s` }); res.end(); };
  const r = await call({
    path: '/oauth2/authorize?client_id=c&response_type=code',
    headers: {
      origin: 'http://evil.example', referer: 'http://localhost:8081/x', 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate',
      'sec-ch-ua': 'x', 'accept-encoding': 'gzip', cookie: 'cognito=abc', 'x-amzn-request-context': '{}',
    },
  });
  const h = emuCalls[0].headers;
  for (const k of ['origin', 'referer', 'sec-fetch-site', 'sec-fetch-mode', 'sec-ch-ua', 'accept-encoding', 'x-amzn-request-context']) assert.equal(h[k], undefined, k);
  assert.equal(h.host, `127.0.0.1:${emuPort}`);
  assert.equal(h.cookie, 'cognito=abc');
  assert.equal(emuCalls[0].url, '/oauth2/authorize?client_id=c&response_type=code');
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, `http://localhost:${proxyPort}/login?client_id=c&state=s`);
});

test('login page: only the exact emulator origin is replaced in HTML, length fixed, Set-Cookie kept', async () => {
  const cookie = 'cognito=tok; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax';
  emuHandler = (req, res) => {
    const html = `<form action="${emuOrigin}/login?x=1"></form><a href="https://127.0.0.1:1/other">ä</a>`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': [cookie, 'b=1; Path=/'] });
    res.end(html);
  };
  const r = await call({ path: '/login?client_id=c' });
  assert.equal(r.body, `<form action="http://localhost:${proxyPort}/login?x=1"></form><a href="https://127.0.0.1:1/other">ä</a>`);
  assert.equal(Number(r.headers['content-length']), r.raw.length);
  assert.deepEqual(r.headers['set-cookie'], [cookie, 'b=1; Path=/']);
});

test('non-HTML bodies are not rewritten', async () => {
  emuHandler = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(`{"u":"${emuOrigin}"}`); };
  const r = await call({ method: 'POST', path: '/oauth2/token', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(r.body, `{"u":"${emuOrigin}"}`);
});

test('encoded HTML cannot be rewritten and gives 502', async () => {
  emuHandler = (req, res) => { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); res.end(zlib.gzipSync('<p>x</p>')); };
  assert.equal((await call({ path: '/login' })).status, 502);
});

test('POST /login streams the form and returns the redirect with the cookie', async () => {
  emuHandler = (req, res) => {
    res.writeHead(302, { location: 'http://localhost:8081/callback?code=1', 'set-cookie': 'cognito=t; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax' });
    res.end();
  };
  const r = await call({ method: 'POST', path: '/login?client_id=c', body: 'username=a&password=b', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:8082' } });
  assert.equal(emuCalls[0].body.toString(), 'username=a&password=b');
  assert.equal(emuCalls[0].headers.origin, undefined);
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, 'http://localhost:8081/callback?code=1');
  assert.match(r.headers['set-cookie'][0], /^cognito=t;.*HttpOnly; Secure; SameSite=Lax$/);
});

test('CORS for token and revoke only for the app origin; emulator CORS is dropped', async () => {
  emuHandler = (req, res) => { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end('{}'); };
  for (const path of ['/oauth2/token', '/oauth2/revoke']) {
    const ok = await call({ method: 'POST', path, headers: { origin: APP }, body: 'x=1' });
    assert.equal(ok.headers['access-control-allow-origin'], APP);
    const foreign = await call({ method: 'POST', path, headers: { origin: 'http://evil.example' }, body: 'x=1' });
    assert.equal(foreign.headers['access-control-allow-origin'], undefined);
    const none = await call({ method: 'POST', path, body: 'x=1' });
    assert.equal(none.headers['access-control-allow-origin'], undefined);
  }
});

test('OPTIONS on Cognito and upload paths: CORS only for the app origin, never forwarded', async () => {
  for (const path of ['/oauth2/token', '/oauth2/revoke', '/oauth2/authorize', '/login', '/_local/upload']) {
    const ok = await call({ method: 'OPTIONS', path, headers: { origin: APP, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    assert.equal(ok.status, 204, path);
    assert.equal(ok.headers['access-control-allow-origin'], APP);
    assert.equal(ok.headers['access-control-allow-headers'], 'content-type');
    const bad = await call({ method: 'OPTIONS', path, headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST' } });
    assert.equal(bad.status, 204);
    assert.equal(Object.keys(bad.headers).filter((k) => k.startsWith('access-control-')).length, 0, path);
  }
  assert.equal(emuCalls.length, 0);
});

test('Cognito endpoints accept only their methods', async () => {
  const cases = [['POST', '/oauth2/authorize'], ['GET', '/oauth2/token'], ['GET', '/oauth2/revoke'], ['DELETE', '/login'], ['PUT', '/login'], ['HEAD', '/login'], ['PATCH', '/oauth2/token']];
  for (const [method, path] of cases) assert.equal((await call({ method, path })).status, 405, `${method} ${path}`);
  assert.equal(emuCalls.length, 0);
});

test('emulator down gives 502 on a Cognito path', async () => {
  const dead = http.createServer();
  const p = await listen(dead);
  await close(dead);
  const px = createProxy({ emuUrl: new URL(`http://127.0.0.1:${p}`), appOrigin: APP });
  const port = await listen(px);
  const status = await new Promise((resolve) => http.get({ host: '127.0.0.1', port, path: '/login', agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }));
  await close(px);
  assert.equal(status, 502);
});

// ---------- logout ----------

test('logout deletes the cookie and redirects to the two allowed addresses only (AC-8)', async () => {
  for (const target of [`${APP}/`, `${APP}/admin/login`]) {
    const r = await call({ path: `/logout?client_id=c&logout_uri=${encodeURIComponent(target)}`, headers: { cookie: 'cognito=abc' } });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, target);
    assert.deepEqual(r.headers['set-cookie'], ['cognito=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax']);
  }
  assert.equal(emuCalls.length, 0);
});

test('logout rejects every other target with 400 and sets no cookie', async () => {
  const bad = [
    'http://evil.example/', `${APP}.evil.example/`, `${APP}/admin`, `${APP}/admin/login/`, `${APP}//evil.example`, `${APP}/?x=1`,
    'http://localhost:8081', 'javascript:alert(1)', '//evil.example/', '',
  ];
  for (const t of bad) {
    const r = await call({ path: `/logout?logout_uri=${encodeURIComponent(t)}` });
    assert.equal(r.status, 400, t);
    assert.equal(r.headers.location, undefined);
    assert.equal(r.headers['set-cookie'], undefined);
  }
  assert.equal((await call({ path: '/logout' })).status, 400);
  assert.equal((await call({ method: 'POST', path: `/logout?logout_uri=${encodeURIComponent(APP + '/')}` })).status, 405);
});

// ---------- upload ----------

test('upload: multipart body unchanged to the bucket, browser headers and cookie removed, 204 readable by the app', async () => {
  emuHandler = (req, res) => { res.writeHead(204, { etag: '"e"', 'access-control-allow-origin': '*', 'set-cookie': 'x=1' }); res.end(); };
  const body = Buffer.concat([Buffer.from('--b\r\nContent-Disposition: form-data; name="key"\r\n\r\nimages/a.png\r\n--b\r\n'), Buffer.from([0, 255, 1, 2]), Buffer.from('\r\n--b--\r\n')]);
  const r = await call({
    method: 'POST', path: '/_local/upload?x=secret', body,
    headers: { 'content-type': 'multipart/form-data; boundary=b', origin: APP, referer: `${APP}/e`, 'sec-fetch-site': 'same-site', cookie: 'cognito=t', authorization: 'Bearer t' },
  });
  assert.equal(r.status, 204);
  assert.equal(r.headers['access-control-allow-origin'], APP);
  assert.equal(r.headers['set-cookie'], undefined);
  const c = emuCalls[0];
  assert.equal(c.method, 'POST');
  assert.equal(c.url, `/${BUCKET}`);
  assert.ok(c.body.equals(body));
  assert.equal(c.headers['content-type'], 'multipart/form-data; boundary=b');
  for (const k of ['origin', 'referer', 'sec-fetch-site', 'cookie', 'authorization']) assert.equal(c.headers[k], undefined, k);
});

test('upload: foreign origin gets no CORS header, other methods 405', async () => {
  emuHandler = (req, res) => { res.writeHead(204); res.end(); };
  const r = await call({ method: 'POST', path: '/_local/upload', body: 'x', headers: { origin: 'http://evil.example' } });
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  for (const method of ['GET', 'PUT', 'DELETE', 'HEAD']) assert.equal((await call({ method, path: '/_local/upload' })).status, 405);
  assert.equal(emuCalls.length, 1);
});

test('upload: S3 error status and body are passed on', async () => {
  emuHandler = (req, res) => { res.writeHead(403, { 'content-type': 'application/xml' }); res.end('<Error/>'); };
  const r = await call({ method: 'POST', path: '/_local/upload', body: 'x' });
  assert.equal(r.status, 403);
  assert.equal(r.body, '<Error/>');
});

// ---------- POST /uploads ----------

test('POST /uploads 200: only url changes, length recalculated (AC-10)', async () => {
  const original = { url: 'https://127.0.0.1:9297/img-bucket', fields: { key: 'images/a.png', policy: 'Ünï', 'x-amz-signature': 'sig' }, maxBytes: 5242880, flag: null, list: [1, 'a'] };
  apiHandler = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(original)); };
  const r = await call({ method: 'POST', path: '/uploads', body: '{}', headers: { 'content-type': 'application/json' } });
  assert.equal(r.status, 200);
  const got = JSON.parse(r.body);
  assert.equal(got.url, `http://localhost:${proxyPort}/_local/upload`);
  assert.deepEqual({ ...got, url: 0 }, { ...original, url: 0 });
  assert.equal(Number(r.headers['content-length']), r.raw.length);
});

test('POST /uploads: errors, other paths and other methods are not rewritten', async () => {
  const body = JSON.stringify({ url: 'https://x/y' });
  apiHandler = (req, res) => { res.writeHead(403, { 'content-type': 'application/json' }); res.end(body); };
  assert.equal((await call({ method: 'POST', path: '/uploads', body: '{}' })).body, body);
  apiHandler = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(body); };
  assert.equal((await call({ method: 'POST', path: '/other', body: '{}' })).body, body);
  assert.equal((await call({ method: 'GET', path: '/uploads' })).body, body);
  apiHandler = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('not json'); };
  assert.equal((await call({ method: 'POST', path: '/uploads', body: '{}' })).body, 'not json');
});

// ---------- images ----------

test('image GET is signed with SigV4 for the exact path that is sent; only listed headers come back', async () => {
  emuHandler = (req, res) => {
    res.writeHead(200, { 'content-length': 3, 'content-type': 'image/png', etag: '"e"', 'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT', 'cache-control': 'max-age=1', 'x-amz-id-2': 'secret', 'set-cookie': 'a=1', server: 'S3' });
    res.end('PNG');
  };
  const r = await call({ path: '/images/ev%201/a%20b.png?token=SECRET', headers: { cookie: 'cognito=t', authorization: 'Bearer t', origin: 'http://evil.example' } });
  assert.equal(r.status, 200);
  assert.equal(r.body, 'PNG');
  assert.deepEqual(Object.keys(r.headers).filter((k) => !['date', 'connection', 'keep-alive', 'x-content-type-options'].includes(k)).sort(),
    ['cache-control', 'content-length', 'content-type', 'etag', 'last-modified']);
  const c = emuCalls[0];
  assert.equal(c.method, 'GET');
  assert.equal(c.url, `/${BUCKET}/images/ev%201/a%20b.png`);
  for (const k of ['cookie', 'origin']) assert.equal(c.headers[k], undefined);
  assert.equal(c.headers.authorization.includes('SECRET'), false);
  const expected = signRequest({
    method: 'GET', host: `127.0.0.1:${emuPort}`, path: c.url, region: 'eu-central-1', ...CREDS, now: new Date(c.headers['x-amz-date'].replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')),
  });
  assert.equal(c.headers.authorization, expected.headers.authorization);
  assert.equal(c.headers['x-amz-security-token'], 'sess');
});

test('image paths that leave images/ are rejected before any emulator call', async () => {
  const bad = [
    '/images/../secret', '/images/%2e%2e/secret', '/images/%2E%2E/x', '/images/a/../../x', '/images/a/./b', '/images/a%2fb', '/images/a%2Fb', '/images/a%5cb', '/images/a\\b',
    '/images/', '/images', '/images//a', '/images/a/', '/images/%zz', '/images/%00', '/images/a%0ab',
  ];
  for (const path of bad) {
    const r = await call({ path });
    assert.equal(r.status, 400, path);
  }
  assert.equal(emuCalls.length, 0);
});

test('images: other methods 405, other prefixes do not reach S3', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal((await call({ method, path: '/images/a.png' })).status, 405, method);
  assert.equal(emuCalls.length, 0);
  const r = await call({ path: '/imagesx/a.png' });
  assert.equal(r.body, 'api'); // goes through the normal API flow
  assert.equal(emuCalls.length, 0);
});

test('double-encoded dots stay a literal key and cannot traverse', async () => {
  emuHandler = (req, res) => { res.writeHead(404); res.end(); };
  await call({ path: '/images/%252e%252e/x' });
  assert.equal(emuCalls[0].url, `/${BUCKET}/images/%252e%252e/x`);
});

test('foreign Host is rejected on AWS paths too', async () => {
  for (const path of ['/login', '/logout', '/_local/upload', '/images/a.png']) assert.equal((await call({ path, host: `evil.example:${proxyPort}` })).status, 403);
  assert.equal(emuCalls.length, 0);
});

test('logs hold method, path and status, never the query, cookies or tokens', async () => {
  const lines = [];
  const orig = process.stdout.write;
  process.stdout.write = (s) => { lines.push(String(s)); return true; };
  try {
    await call({ path: '/oauth2/authorize?code=SECRETCODE&state=S', headers: { cookie: 'cognito=SECRETCOOKIE', authorization: 'Bearer SECRETTOKEN' } });
    await call({ path: '/images/a.png?token=SECRETQ' });
  } finally {
    process.stdout.write = orig;
  }
  const text = lines.join('');
  assert.match(text, /\/oauth2\/authorize/);
  for (const s of ['SECRET', AKIA()]) assert.equal(text.includes(s), false, s);
});
function AKIA() { return CREDS.secretAccessKey; }

// ---------- pure functions ----------

test('parseCredentialsIni reads [default], optional token, rejects missing keys', () => {
  const ini = '# c\n[other]\naws_access_key_id=X\naws_secret_access_key=Y\n[default]\naws_access_key_id = A\r\naws_secret_access_key = B/c=\naws_session_token = T\n';
  assert.deepEqual(parseCredentialsIni(ini), { accessKeyId: 'A', secretAccessKey: 'B/c=', sessionToken: 'T' });
  assert.deepEqual(parseCredentialsIni('[default]\naws_access_key_id=A\naws_secret_access_key=B'), { accessKeyId: 'A', secretAccessKey: 'B' });
  assert.throws(() => parseCredentialsIni('[other]\naws_access_key_id=A\naws_secret_access_key=B'), /default/);
});

test('parseImagePath and imageObjectPath', () => {
  assert.deepEqual(parseImagePath('/images/a/b%20c.png'), ['images', 'a', 'b c.png']);
  assert.equal(imageObjectPath('bk', ['images', 'a', 'b c+d.png']), '/bk/images/a/b%20c%2Bd.png');
  assert.equal(parseImagePath('/other/a'), null);
  assert.equal(parseImagePath('/images/..'), null);
});

test('rewriteUploadBody, replaceOrigin, corsFor', () => {
  assert.equal(rewriteUploadBody('[]', 'http://p'), null);
  assert.equal(rewriteUploadBody('{"a":1}', 'http://p'), null);
  assert.equal(rewriteUploadBody('{"url":1}', 'http://p'), null);
  assert.equal(JSON.parse(rewriteUploadBody('{"url":"u","a":1}', 'http://p')).url, 'http://p/_local/upload');
  assert.equal(replaceOrigin('a https://h:1/x https://h:12/y', 'https://h:1', 'http://p'), 'a http://p/x http://p2/y');
  assert.deepEqual(corsFor({ appOrigin: APP }, { method: 'GET', headers: { origin: `${APP}/` } }, ['GET']), {});
});
