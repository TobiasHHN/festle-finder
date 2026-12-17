// Local proxy (feature 018), part 2: emulated Cognito pages, logout, image upload and image reads.
// Built-in modules only. No imports from proxy.mjs (it imports this file).
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { signRequest, uriEncode } from './sigv4.mjs';

const UPSTREAM_TIMEOUT_MS = 30000;
const MAX_HTML = 2 * 1024 * 1024;

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]);

export function hopByHopNames(headers) {
  const names = new Set(HOP_BY_HOP);
  const conn = headers['connection'];
  const list = Array.isArray(conn) ? conn.join(',') : conn;
  if (list) for (const t of String(list).split(',')) if (t.trim()) names.add(t.trim().toLowerCase());
  return names;
}

export function stripHopByHop(headers) {
  const drop = hopByHopNames(headers);
  const out = {};
  for (const [k, v] of Object.entries(headers)) if (!drop.has(k.toLowerCase())) out[k.toLowerCase()] = v;
  return out;
}

// ---------- pure helpers ----------

// Cognito endpoints and the methods the proxy lets through (OPTIONS is handled separately).
export const COGNITO_METHODS = {
  '/oauth2/authorize': ['GET'],
  '/login': ['GET', 'POST'],
  '/oauth2/token': ['POST'],
  '/oauth2/revoke': ['POST'],
};

export const UPLOAD_PATH = '/_local/upload';

export function isCognitoPath(pathname) {
  return Object.prototype.hasOwnProperty.call(COGNITO_METHODS, pathname);
}

// Headers a browser adds on its own that the emulator refuses (Origin, Referer, Sec-*), plus accept-encoding.
export function stripBrowserHeaders(headers) {
  const out = stripHopByHop(headers);
  for (const k of Object.keys(out)) {
    if (k === 'origin' || k === 'referer' || k === 'accept-encoding' || k === 'x-amzn-request-context' || k.startsWith('sec-')) delete out[k];
  }
  return out;
}

// CORS only for the app's origin; any other origin (or none) gets nothing.
export function corsFor(config, req, methods) {
  const origin = req.headers['origin'];
  if (origin === undefined || origin !== config.appOrigin) return {};
  const h = { 'access-control-allow-origin': config.appOrigin, vary: 'Origin' };
  if (req.method === 'OPTIONS') {
    h['access-control-allow-methods'] = methods.join(', ');
    h['access-control-allow-headers'] = req.headers['access-control-request-headers'] || 'content-type, authorization';
    h['access-control-max-age'] = '600';
  }
  return h;
}

export function proxyOriginOf(req) {
  const port = String(req.headers.host || '').split(':').pop();
  return `http://localhost:${port}`;
}

// Replaces exactly the emulator origin; nothing else.
export function replaceOrigin(text, emuOrigin, proxyOrigin) {
  return text.split(emuOrigin).join(proxyOrigin);
}

export function rewriteLocation(location, emuOrigin, proxyOrigin) {
  return typeof location === 'string' ? replaceOrigin(location, emuOrigin, proxyOrigin) : location;
}

// Replaces only `url` in a 200 JSON answer of POST /uploads; returns the new body or null if unchanged.
export function rewriteUploadBody(bodyText, proxyOrigin) {
  let obj;
  try { obj = JSON.parse(bodyText); } catch { return null; }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.url !== 'string') return null;
  return JSON.stringify({ ...obj, url: `${proxyOrigin}${UPLOAD_PATH}` });
}

// Cookie deletion for logout: the `cognito` cookie, with the attributes of the original.
export const LOGOUT_COOKIES = ['cognito=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax'];

export function allowedLogoutTargets(appOrigin) {
  return [`${appOrigin}/`, `${appOrigin}/admin/login`];
}

// Validates and canonicalizes an image path. Returns the decoded key segments or null.
// Only `images/<segment>[/<segment>...]`; no `.`/`..`, no empty segments, no encoded slash or backslash.
export function parseImagePath(rawPathname) {
  if (typeof rawPathname !== 'string' || !rawPathname.startsWith('/images/')) return null;
  if (/%2f|%5c/i.test(rawPathname) || rawPathname.includes('\\')) return null;
  let decoded;
  try { decoded = decodeURIComponent(rawPathname.slice(1)); } catch { return null; }
  if (/[\\\u0000-\u001f\u007f]/.test(decoded)) return null;
  const segments = decoded.split('/');
  if (segments.length < 2 || segments[0] !== 'images') return null;
  for (const s of segments) if (s === '' || s === '.' || s === '..') return null;
  return segments;
}

// Path style: /<bucket>/<encoded segments>. This exact string is signed and sent.
export function imageObjectPath(bucket, segments) {
  return `/${bucket}/${segments.map(uriEncode).join('/')}`;
}

export function parseCredentialsIni(text, profile = 'default') {
  let section = null;
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const m = /^\[(.+)\]$/.exec(line);
    if (m) { section = m[1].trim(); continue; }
    if (section !== profile) continue;
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  if (!out.aws_access_key_id || !out.aws_secret_access_key) throw new Error(`EMU_CREDENTIALS_FILE has no [${profile}] keys`);
  const creds = { accessKeyId: out.aws_access_key_id, secretAccessKey: out.aws_secret_access_key };
  if (out.aws_session_token) creds.sessionToken = out.aws_session_token;
  return creds;
}

export function readCredentialsFile(file) {
  return parseCredentialsIni(fs.readFileSync(file, 'utf8'));
}

// Upstream request options for the emulator (verification stays on, CA from config).
export function emuRequestOptions(config, { method, path, headers }) {
  const e = config.emuUrl;
  const opts = {
    protocol: e.protocol,
    hostname: e.hostname.replace(/^\[|\]$/g, ''),
    port: e.port || (e.protocol === 'https:' ? 443 : 80),
    method,
    path,
    headers: { ...headers, host: e.host },
    agent: false,
    timeout: UPSTREAM_TIMEOUT_MS,
  };
  if (e.protocol === 'https:') opts.ca = config.ca;
  return opts;
}

// ---------- handlers ----------

function send(res, status, headers, body) {
  if (res.headersSent) { res.destroy(); return; }
  const buf = body === undefined ? Buffer.alloc(0) : Buffer.from(body);
  res.writeHead(status, { ...headers, 'content-length': buf.length });
  res.end(buf);
}

const sendJsonWith = (res, status, obj, extra = {}) => send(res, status, { 'content-type': 'application/json', ...extra }, JSON.stringify(obj));

function methodNotAllowed(config, req, res, methods) {
  sendJsonWith(res, 405, { message: 'Method Not Allowed' }, { allow: methods.join(', '), ...corsFor(config, req, methods) });
  return { status: 405 };
}

function preflight(config, req, res, methods) {
  send(res, 204, corsFor(config, req, methods));
  return { status: 204 };
}

function readLimited(stream, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    stream.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); stream.destroy(); return; }
      chunks.push(c);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    stream.on('aborted', () => reject(new Error('aborted')));
  });
}

// Sends the request to the emulator; `onResponse(ures, finish)` writes the answer, `finish` reports the status.
function callEmulator(config, req, res, track, opts, bodyFrom, onResponse) {
  return new Promise((resolve) => {
    const fail = () => {
      if (!res.headersSent) sendJsonWith(res, 502, { message: 'Bad Gateway' }); else res.destroy();
      resolve({ status: 502 });
    };
    const mod = opts.protocol === 'https:' ? https : http;
    let ureq;
    try { ureq = mod.request(opts, (ures) => onResponse(ures, (status) => resolve({ status }), fail)); } catch { fail(); return; }
    track(ureq);
    ureq.on('timeout', () => ureq.destroy(new Error('timeout')));
    ureq.on('error', fail);
    if (bodyFrom) {
      req.on('error', () => ureq.destroy());
      req.pipe(ureq);
    } else {
      ureq.end();
    }
  });
}

function handleCognito({ config, req, res, track }, pathname) {
  const methods = COGNITO_METHODS[pathname];
  if (req.method === 'OPTIONS') return preflight(config, req, res, methods);
  if (!methods.includes(req.method)) return methodNotAllowed(config, req, res, methods);
  const emuOrigin = config.emuUrl.origin;
  const proxyOrigin = proxyOriginOf(req);
  const cors = corsFor(config, req, methods);
  const opts = emuRequestOptions(config, { method: req.method, path: req.url, headers: stripBrowserHeaders(req.headers) });
  return callEmulator(config, req, res, track, opts, req.method !== 'GET', (ures, finish, fail) => {
    const headers = stripHopByHop(ures.headers); // set-cookie stays as it is
    for (const k of Object.keys(headers)) if (k.startsWith('access-control-')) delete headers[k];
    if (headers.location !== undefined) headers.location = rewriteLocation(headers.location, emuOrigin, proxyOrigin);
    const isHtml = /^text\/html\b/i.test(String(headers['content-type'] || ''));
    if (isHtml) {
      if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') { ures.resume(); fail(); return; }
      readLimited(ures, MAX_HTML).then((buf) => {
        const body = Buffer.from(replaceOrigin(buf.toString('utf8'), emuOrigin, proxyOrigin));
        headers['content-length'] = body.length;
        delete headers['transfer-encoding'];
        res.writeHead(ures.statusCode, { ...headers, ...cors });
        res.end(body);
        finish(ures.statusCode);
      }).catch(fail);
      return;
    }
    res.writeHead(ures.statusCode, { ...headers, ...cors });
    ures.on('error', () => res.destroy());
    ures.pipe(res);
    res.on('close', () => finish(ures.statusCode));
  });
}

function handleLogout({ config, req, res }) {
  if (req.method !== 'GET') return methodNotAllowed(config, req, res, ['GET']);
  let target = null;
  try { target = new URL(req.url, 'http://x').searchParams.get('logout_uri'); } catch { /* 400 below */ }
  if (target === null || !allowedLogoutTargets(config.appOrigin).includes(target)) {
    sendJsonWith(res, 400, { message: 'logout_uri not allowed' });
    return { status: 400 };
  }
  send(res, 302, { location: target, 'set-cookie': LOGOUT_COOKIES, 'cache-control': 'no-store' });
  return { status: 302 };
}

function handleUpload({ config, req, res, track }) {
  const methods = ['POST'];
  if (req.method === 'OPTIONS') return preflight(config, req, res, methods);
  if (req.method !== 'POST') return methodNotAllowed(config, req, res, methods);
  const cors = corsFor(config, req, methods);
  const headers = stripBrowserHeaders(req.headers);
  delete headers.cookie; // the login cookie has nothing to do with S3
  delete headers.authorization;
  const opts = emuRequestOptions(config, { method: 'POST', path: `/${config.bucket}`, headers });
  return callEmulator(config, req, res, track, opts, true, (ures, finish) => {
    const headers = { ...cors };
    for (const k of ['content-type', 'content-length', 'etag']) if (ures.headers[k] !== undefined) headers[k] = ures.headers[k];
    res.writeHead(ures.statusCode, headers);
    ures.on('error', () => res.destroy());
    ures.pipe(res);
    res.on('close', () => finish(ures.statusCode));
  });
}

const IMAGE_FORWARD = ['content-type', 'content-length', 'etag', 'last-modified', 'cache-control'];

function handleImage({ config, req, res, track }, pathname) {
  if (req.method !== 'GET') return methodNotAllowed(config, req, res, ['GET']);
  const segments = parseImagePath(pathname);
  if (!segments) {
    sendJsonWith(res, 400, { message: 'Bad image path' });
    return { status: 400 };
  }
  const path = imageObjectPath(config.bucket, segments);
  const signed = signRequest({
    method: 'GET', host: config.emuUrl.host, path, region: config.region, ...config.credentials,
  });
  const opts = emuRequestOptions(config, { method: 'GET', path, headers: signed.headers });
  return callEmulator(config, req, res, track, opts, false, (ures, finish) => {
    const headers = {};
    for (const k of IMAGE_FORWARD) if (ures.headers[k] !== undefined) headers[k] = ures.headers[k];
    headers['x-content-type-options'] = 'nosniff';
    res.writeHead(ures.statusCode, headers);
    ures.on('error', () => res.destroy());
    ures.pipe(res);
    res.on('close', () => finish(ures.statusCode));
  });
}

// Routes for proxy.mjs: { name, match(req, pathname), handle(ctx) }, first match wins.
export const awsRoutes = [
  { name: 'cognito', match: (req, p) => isCognitoPath(p), handle: (ctx) => handleCognito(ctx, ctx.req.url.split('?')[0]) },
  { name: 'logout', match: (req, p) => p === '/logout', handle: (ctx) => handleLogout(ctx) },
  { name: 'upload', match: (req, p) => p === UPLOAD_PATH, handle: (ctx) => handleUpload(ctx) },
  { name: 'images', match: (req, p) => p === '/images' || p.startsWith('/images/'), handle: (ctx) => handleImage(ctx, ctx.req.url.split('?')[0]) },
];
