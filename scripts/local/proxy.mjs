// Local proxy (feature 018). Part 1: API calls through the emulated API Gateway.
// Part 2 (login, logout, upload, images) lives in proxy-aws.mjs. Built-in modules only.
// Pure helpers are exported for tests.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { awsRoutes, hopByHopNames, stripHopByHop, readCredentialsFile, rewriteUploadBody, proxyOriginOf } from './proxy-aws.mjs';

export { hopByHopNames, stripHopByHop };

const MAX_GATEWAY_BODY = 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30000;
export const MARKER_HEADER = 'x-local-context';
export const CONTEXT_HEADER = 'x-amzn-request-context';

// ---------- pure helpers ----------

export function isLoopbackHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

export function assertLoopbackUrl(name, value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`${name} must be http or https`);
  if (!isLoopbackHostname(u.hostname)) throw new Error(`${name} must point to a loopback address (127.0.0.1 or localhost)`);
  return u;
}

// Only localhost and 127.0.0.1 with the proxy's own port are accepted (DNS rebinding protection).
export function isAllowedHost(hostHeader, port) {
  if (typeof hostHeader !== 'string') return false;
  const h = hostHeader.toLowerCase();
  return h === `localhost:${port}` || h === `127.0.0.1:${port}`;
}

// `["creator"]` -> `[creator]`, `["a","b"]` -> `[a b]`. Anything else stays unchanged.
export function convertGroupsText(text) {
  if (typeof text !== 'string') return text;
  try {
    const arr = JSON.parse(text);
    if (Array.isArray(arr) && arr.every((x) => typeof x === 'string')) return `[${arr.join(' ')}]`;
  } catch { /* not JSON: leave it */ }
  return text;
}

// Returns a new context object; the input is not modified.
export function convertContext(ctx) {
  const copy = JSON.parse(JSON.stringify(ctx));
  const claims = copy?.authorizer?.jwt?.claims;
  if (claims && typeof claims['cognito:groups'] === 'string') {
    claims['cognito:groups'] = convertGroupsText(claims['cognito:groups']);
  }
  return copy;
}

// JSON that is safe as a header value: everything outside printable ASCII becomes \uXXXX.
export function encodeHeaderJson(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

// With `req`, a context for another method or path is refused (throws).
export function buildContextHeader(ctxBody, req) {
  const ctx = JSON.parse(ctxBody);
  if (req && !contextMatchesRequest(ctx, req)) throw new Error('context does not match the request');
  return encodeHeaderJson(convertContext(ctx));
}

export function isAllowedByGateway(status, headers) {
  return status === 200 && headers[MARKER_HEADER] === '1';
}

export function corsHeadersOf(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.startsWith('access-control-') || k === 'vary') out[k] = v;
  }
  return out;
}

function mergeVary(a, b) {
  const set = [];
  for (const v of [a, b]) {
    if (!v) continue;
    for (const t of String(v).split(',')) {
      const s = t.trim();
      if (s && !set.some((x) => x.toLowerCase() === s.toLowerCase())) set.push(s);
    }
  }
  return set.join(', ');
}

// Headers for the answer of our API: API headers, hop-by-hop removed, gateway CORS added.
export function mergeResponseHeaders(apiHeaders, gatewayCors) {
  const out = stripHopByHop(apiHeaders);
  for (const k of Object.keys(out)) if (k.startsWith('access-control-')) delete out[k];
  const vary = mergeVary(out['vary'], gatewayCors['vary']);
  for (const [k, v] of Object.entries(gatewayCors)) if (k !== 'vary') out[k] = v;
  if (vary) out['vary'] = vary;
  return out;
}

// Only a Bearer token is forwarded: the emulator could pick another service from a signed (AWS4-HMAC-SHA256) header.
export function isBearerAuthorization(value) {
  return typeof value === 'string' && /^bearer /i.test(value);
}

// Returns null when the request target is a canonical path, else the reason. Query strings are not judged.
// Gateway and API must judge the same path, so ambiguous forms (empty segments, dot segments, encoded
// slashes and backslashes, absolute-form URLs) are refused before any upstream call.
export function nonCanonicalReason(target) {
  if (typeof target !== 'string' || !target.startsWith('/')) return 'path does not start with /';
  const pathname = target.split('?')[0];
  if (pathname.includes('\\')) return 'backslash in path';
  if (/%(?![0-9a-fA-F]{2})/.test(pathname)) return 'invalid percent-encoding';
  const segments = pathname.split('/').slice(1);
  for (let i = 0; i < segments.length; i++) {
    const raw = segments[i];
    if (raw === '' && i < segments.length - 1) return 'empty path segment';
    let decoded;
    try { decoded = decodeURIComponent(raw); } catch { return 'invalid percent-encoding'; }
    if (decoded === '.' || decoded === '..') return 'dot segment';
    if (decoded.includes('/') || decoded.includes('\\')) return 'encoded slash or backslash';
  }
  return null;
}

// The context of the gateway must belong to this very request: same method, same path. The emulated gateway
// reports the path decoded ("/events/a b" for "/events/a%20b"); the raw form is accepted too. Never decode the
// reported path again: "%2541" is the text "%41", not "A".
export function contextMatchesRequest(ctx, req) {
  const http_ = ctx?.http;
  if (!http_ || http_.method !== req.method || typeof http_.path !== 'string') return false;
  const raw = (req.url || '').split('?')[0];
  let decoded = null;
  try { decoded = decodeURIComponent(raw); } catch { /* only the raw form can match */ }
  return http_.path === raw || (decoded !== null && http_.path === decoded);
}

// What the gateway sees: method, raw path, Authorization, Origin and the preflight request headers
// (without them the gateway answers a preflight with the origin only). No body.
export function gatewayRequestOptions(config, req) {
  const g = config.gatewayUrl;
  const headers = {};
  if (isBearerAuthorization(req.headers['authorization'])) headers['authorization'] = req.headers['authorization'];
  if (req.headers['origin'] !== undefined) headers['origin'] = req.headers['origin'];
  for (const h of ['access-control-request-method', 'access-control-request-headers']) {
    if (req.headers[h] !== undefined) headers[h] = req.headers[h];
  }
  const opts = {
    protocol: g.protocol,
    hostname: g.hostname.replace(/^\[|\]$/g, ''),
    port: g.port || (g.protocol === 'https:' ? 443 : 80),
    method: req.method,
    path: req.url,
    headers,
    agent: false,
    timeout: UPSTREAM_TIMEOUT_MS,
  };
  if (g.protocol === 'https:') opts.ca = config.ca; // verification stays on
  return opts;
}

export function apiRequestOptions(config, req, contextHeader) {
  const a = config.apiUrl;
  const headers = stripHopByHop(req.headers);
  delete headers[CONTEXT_HEADER];
  delete headers['host'];
  if (!isBearerAuthorization(headers['authorization'])) delete headers['authorization'];
  headers[CONTEXT_HEADER] = contextHeader;
  return {
    protocol: a.protocol,
    hostname: a.hostname.replace(/^\[|\]$/g, ''),
    port: a.port || 80,
    method: req.method,
    path: req.url,
    headers,
    agent: false,
    timeout: UPSTREAM_TIMEOUT_MS,
  };
}

export function loadConfig(env = process.env) {
  const need = (n) => {
    if (!env[n]) throw new Error(`${n} is not set`);
    return env[n];
  };
  const emuUrl = assertLoopbackUrl('EMU_ENDPOINT', need('EMU_ENDPOINT'));
  const gatewayUrl = assertLoopbackUrl('GATEWAY_URL', need('GATEWAY_URL'));
  const apiUrl = assertLoopbackUrl('API_URL', need('API_URL'));
  const bucket = need('IMAGE_BUCKET');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('IMAGE_BUCKET is not a valid bucket name');
  const region = need('AWS_REGION');
  if (!/^[a-z0-9-]+$/.test(region)) throw new Error('AWS_REGION is invalid');
  const credentials = readCredentialsFile(need('EMU_CREDENTIALS_FILE'));
  let ca;
  // The emulator's address is https in practice: always verify with its CA.
  if (emuUrl.protocol === 'https:' || gatewayUrl.protocol === 'https:') ca = fs.readFileSync(need('EMU_CA_FILE'));
  const port = Number(env.LOCAL_PROXY_PORT || 8082);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('LOCAL_PROXY_PORT is invalid');
  return {
    port, emuUrl, gatewayUrl, apiUrl, ca, bucket, region, credentials,
    appOrigin: env.APP_ORIGIN || 'http://localhost:8081',
  };
}

// ---------- request handling ----------

function log(fields) {
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), ...fields }) + '\n');
}

function sendJson(res, status, obj) {
  if (res.headersSent) { res.destroy(); return; }
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

const badGateway = (res) => sendJson(res, 502, { message: 'Bad Gateway' });

function readLimited(stream, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    stream.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('response too large')); stream.destroy(); return; }
      chunks.push(c);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    stream.on('aborted', () => reject(new Error('aborted')));
  });
}

// Calls the gateway; resolves { status, headers, body }. Rejects when unreachable.
function callGateway(config, req, track) {
  return new Promise((resolve, reject) => {
    let opts;
    try { opts = gatewayRequestOptions(config, req); } catch (e) { reject(e); return; }
    const mod = opts.protocol === 'https:' ? https : http;
    const greq = mod.request(opts, (gres) => {
      readLimited(gres, MAX_GATEWAY_BODY)
        .then((body) => resolve({ status: gres.statusCode, headers: gres.headers, body }))
        .catch(reject);
    });
    track(greq);
    greq.on('timeout', () => greq.destroy(new Error('gateway timeout')));
    greq.on('error', reject);
    greq.end();
  });
}

function sendGatewayAnswer(req, res, gw) {
  const headers = stripHopByHop(gw.headers);
  delete headers[MARKER_HEADER];
  headers['content-length'] = gw.body.length;
  res.writeHead(gw.status, headers);
  res.end(req.method === 'HEAD' ? undefined : gw.body);
}

// Answer of POST /uploads: only the field `url` points to the proxy. Everything else stays as it is.
function sendUploadAnswer(req, res, ares, headers) {
  return readLimited(ares, MAX_GATEWAY_BODY).then((buf) => {
    const rewritten = rewriteUploadBody(buf.toString('utf8'), proxyOriginOf(req));
    const out = rewritten === null ? buf : Buffer.from(rewritten);
    headers['content-length'] = out.length;
    delete headers['transfer-encoding'];
    res.writeHead(ares.statusCode, headers);
    res.end(out);
  });
}

// Default route: gateway first, then our API.
async function handleApi(config, req, res, track) {
  const reason = nonCanonicalReason(req.url);
  if (reason) {
    sendJson(res, 400, { message: `Bad Request: ${reason}` });
    return { status: 400 };
  }
  if (req.method === 'HEAD') {
    // AWS would judge HEAD differently from GET, so it is not forwarded at all.
    sendJson(res, 405, { message: 'Method Not Allowed' });
    return { status: 405 };
  }
  const pathname = (req.url || '').split('?')[0];
  let gw;
  try {
    gw = await callGateway(config, req, track);
  } catch {
    return { status: badGateway(res) ?? 502 };
  }
  if (req.method === 'OPTIONS') {
    // Preflight is answered by the gateway alone; never call the API.
    // The emulated gateway answers a preflight on a route with an authorizer with 401 (not verified on real AWS, see plan R-9), but
    // still sends the CORS headers. A browser needs a 2xx, so a preflight the gateway allowed becomes 204.
    const allowed = req.headers['access-control-request-method'] !== undefined
      && gw.headers['access-control-allow-origin'] !== undefined && gw.headers['access-control-allow-methods'] !== undefined;
    if (gw.headers[MARKER_HEADER] !== undefined || allowed) gw = { ...gw, status: 204, body: Buffer.alloc(0) };
    sendGatewayAnswer(req, res, gw);
    return { status: gw.status };
  }
  if (!isAllowedByGateway(gw.status, gw.headers)) {
    sendGatewayAnswer(req, res, gw);
    return { status: gw.status };
  }
  let contextHeader;
  try {
    contextHeader = buildContextHeader(gw.body.toString('utf8'), req);
  } catch {
    badGateway(res);
    return { status: 502 };
  }
  const cors = corsHeadersOf(gw.headers);
  return new Promise((resolve) => {
    let areq;
    try {
      const opts = apiRequestOptions(config, req, contextHeader);
      areq = http.request(opts, (ares) => {
        let headers;
        try { headers = mergeResponseHeaders(ares.headers, cors); } catch { ares.resume(); badGateway(res); resolve({ status: 502 }); return; }
        if (req.method === 'POST' && pathname === '/uploads' && ares.statusCode === 200
          && (!headers['content-encoding'] || headers['content-encoding'] === 'identity')) {
          sendUploadAnswer(req, res, ares, headers).then(() => resolve({ status: 200 })).catch(() => { badGateway(res); resolve({ status: 502 }); });
          return;
        }
        res.writeHead(ares.statusCode, headers);
        ares.on('error', () => res.destroy());
        ares.pipe(res);
        res.on('close', () => resolve({ status: ares.statusCode }));
      });
    } catch {
      badGateway(res);
      resolve({ status: 502 });
      return;
    }
    track(areq);
    areq.on('timeout', () => areq.destroy(new Error('api timeout')));
    areq.on('error', () => { badGateway(res); resolve({ status: 502 }); });
    // The body is read only now, after the gateway agreed.
    req.on('error', () => areq.destroy());
    req.pipe(areq);
  });
}

// Route table: first match wins. Each route: { name, match(req, pathname), handle(ctx) }
// where ctx = { config, req, res, track } and handle resolves { status } for the log line.
export const defaultRoutes = [
  ...awsRoutes, // login, logout, upload, images (proxy-aws.mjs)
  { name: 'api', match: () => true, handle: ({ config, req, res, track }) => handleApi(config, req, res, track) },
];

export function createProxy(config, extraRoutes = []) {
  const routes = [...extraRoutes, ...defaultRoutes];
  const server = http.createServer((req, res) => {
    const pathname = (req.url || '').split('?')[0];
    const upstreams = new Set();
    const track = (r) => {
      upstreams.add(r);
      r.on('close', () => upstreams.delete(r));
    };
    const abort = () => { for (const r of upstreams) r.destroy(); };
    res.on('close', () => { if (!res.writableFinished) abort(); });
    res.on('error', abort);
    req.on('error', abort);

    let logged = false;
    const done = (status) => {
      if (logged) return;
      logged = true;
      log({ level: 'info', msg: 'request', method: req.method, path: pathname, status });
    };

    if (!isAllowedHost(req.headers.host, req.socket.localPort)) {
      sendJson(res, 403, { message: 'Forbidden host' });
      done(403);
      return;
    }
    const route = routes.find((r) => r.match(req, pathname));
    Promise.resolve()
      .then(() => route.handle({ config, req, res, track }))
      .then((r) => done(r?.status ?? res.statusCode))
      .catch(() => {
        if (!res.headersSent) badGateway(res); else res.destroy();
        done(502);
      });
  });
  server.keepAliveTimeout = 5000;
  return server;
}

// ---------- main ----------

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    process.stderr.write(`proxy: ${e.message}\n`);
    process.exit(1);
  }
  const server = createProxy(config);
  server.on('error', (e) => {
    process.stderr.write(`proxy: ${e.message}\n`);
    process.exit(1);
  });
  server.listen(config.port, '127.0.0.1', () => {
    process.stdout.write(`proxy listening on http://127.0.0.1:${server.address().port}\n`);
  });
  const stop = () => {
    server.close(() => process.exit(0));
    if (server.closeAllConnections) server.closeAllConnections();
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
