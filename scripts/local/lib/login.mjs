// PKCE login through the local proxy, the way the browser does it (feature 018, T-8; also used by T-9).
// Built-in modules only (fetch of Node.js).
//   GET /oauth2/authorize -> redirects to /login -> POST username/password -> Location with ?code=...
//   -> POST /oauth2/token
// The redirect to the app's callback is NOT followed: the code is taken from the Location header.
// Cookies are kept in memory for one login. Tokens and passwords are never logged and never put into
// an error message.
import crypto from 'node:crypto';

export class LoginError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'LoginError';
    this.status = status;
    this.code = code;
  }
}

const SCOPE = 'openid email profile';
const MAX_REDIRECTS = 8;

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function makePkce() {
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, state: b64url(crypto.randomBytes(16)) };
}

export function callbackUrlFor(pool, appOrigin) {
  return pool === 'admin' ? `${appOrigin}/admin/auth/callback` : `${appOrigin}/auth/callback`;
}

// Minimal cookie jar: name -> value of the Set-Cookie headers. Expired or empty cookies are removed.
export function createJar() {
  const m = new Map();
  return {
    absorb(setCookies) {
      for (const sc of setCookies ?? []) {
        const [pair, ...attrs] = String(sc).split(';');
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        const expired = attrs.some((a) => /^\s*max-age\s*=\s*(0|-\d+)\s*$/i.test(a));
        if (expired || value === '') m.delete(name);
        else m.set(name, value);
      }
    },
    header() {
      return [...m].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    size: () => m.size,
  };
}

const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Finds the login form: its action and the hidden/other input defaults. Pure, tested.
export function parseLoginForm(html) {
  const forms = [...String(html).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
  for (const [, attrs, body] of forms) {
    if (!/name\s*=\s*["']?password["']?/i.test(body)) continue;
    const act = /\baction\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
    const fields = {};
    for (const [, tag] of body.matchAll(/<input\b([^>]*)>/gi)) {
      const name = /\bname\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
      if (!name) continue;
      const type = (/\btype\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)?.[2] ?? /\btype\s*=\s*'([^']*)'/i.exec(tag)?.[1] ?? 'text').toLowerCase();
      if (type === 'submit' || type === 'button') continue;
      const val = /\bvalue\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
      fields[decodeEntities(name[2] ?? name[3])] = val ? decodeEntities(val[2] ?? val[3] ?? '') : '';
    }
    return { action: act ? decodeEntities(act[2] ?? act[3] ?? '') : '', fields };
  }
  return null;
}

// Pure: the code of the final redirect, or throws. `expectedPrefix` is the callback URL.
export function codeFromLocation(location, expectedPrefix, state) {
  let u;
  try {
    u = new URL(location);
  } catch {
    return null;
  }
  if (`${u.origin}${u.pathname}` !== expectedPrefix) return null;
  if (u.searchParams.get('error')) throw new LoginError(`login refused by the identity provider (${u.searchParams.get('error')})`);
  if (u.searchParams.get('state') !== state) throw new LoginError('login answered with a wrong state');
  const code = u.searchParams.get('code');
  if (!code) throw new LoginError('login redirect carries no code');
  return code;
}

// Signs in and returns { idToken, accessToken, refreshToken, expiresIn }.
// opts: { proxyUrl, clientId, redirectUri, username, password, fetchImpl? }
export async function login(opts) {
  const f = opts.fetchImpl ?? fetch;
  const proxy = new URL(opts.proxyUrl);
  const jar = createJar();
  const { verifier, challenge, state } = makePkce();

  async function hop(url, init = {}) {
    const headers = { ...(init.headers ?? {}) };
    const cookie = jar.header();
    if (cookie) headers.cookie = cookie;
    let res;
    try {
      res = await f(url, { ...init, headers, redirect: 'manual' });
    } catch (e) {
      throw new LoginError(`proxy not reachable (${e?.cause?.code ?? e?.code ?? 'network error'})`);
    }
    jar.absorb(res.headers.getSetCookie?.() ?? []);
    return res;
  }

  const auth = new URL('/oauth2/authorize', proxy);
  for (const [k, v] of Object.entries({
    client_id: opts.clientId, response_type: 'code', scope: SCOPE, redirect_uri: opts.redirectUri,
    state, code_challenge: challenge, code_challenge_method: 'S256',
  })) auth.searchParams.set(k, v);

  // 1. authorize, follow redirects inside the proxy until the login page
  let url = auth.toString();
  let html = null;
  for (let i = 0; i < MAX_REDIRECTS && html === null; i++) {
    const res = await hop(url);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new LoginError('authorize redirect without Location', { status: res.status });
      const next = new URL(loc, url);
      if (next.origin !== proxy.origin) {
        // a redirect to the app right away: the cookie of an earlier login is still valid in this jar? not possible, fresh jar
        throw new LoginError(`authorize redirected away from the proxy (${next.pathname})`, { status: res.status });
      }
      url = next.toString();
      continue;
    }
    if (res.status !== 200) throw new LoginError('authorize failed', { status: res.status });
    html = await res.text();
  }
  if (html === null) throw new LoginError('authorize redirected too often');

  // 2. login form
  const form = parseLoginForm(html);
  if (!form) throw new LoginError('login page has no username/password form');
  const userField = Object.keys(form.fields).find((k) => /user/i.test(k)) ?? 'username';
  const passField = Object.keys(form.fields).find((k) => /pass/i.test(k)) ?? 'password';
  const body = new URLSearchParams({ ...form.fields, [userField]: opts.username, [passField]: opts.password });
  let postUrl = new URL(form.action || url, url);
  if (postUrl.origin !== proxy.origin) throw new LoginError('login form posts away from the proxy');

  // 3. post the credentials; follow redirects inside the proxy, stop at the app's callback
  let code = null;
  let init = { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() };
  for (let i = 0; i < MAX_REDIRECTS && code === null; i++) {
    const res = await hop(postUrl.toString(), init);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new LoginError('login redirect without Location', { status: res.status });
      const next = new URL(loc, postUrl);
      code = codeFromLocation(next.toString(), opts.redirectUri, state);
      if (code === null) {
        if (next.origin !== proxy.origin) throw new LoginError(`login redirected to an unexpected address (${next.origin}${next.pathname})`, { status: res.status });
        postUrl = next;
        init = { method: 'GET' };
      }
      continue;
    }
    // a 200 here is the login page again: wrong user or password
    throw new LoginError(res.status === 200 ? 'login rejected (user or password not accepted)' : 'login failed', { status: res.status });
  }
  if (code === null) throw new LoginError('login redirected too often');

  // 4. token
  const tokenRes = await hop(new URL('/oauth2/token', proxy).toString(), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: opts.clientId, code, redirect_uri: opts.redirectUri, code_verifier: verifier,
    }).toString(),
  });
  let json = null;
  try {
    json = await tokenRes.json();
  } catch { /* handled below */ }
  if (tokenRes.status !== 200 || !json || typeof json.id_token !== 'string') {
    throw new LoginError('token request failed', { status: tokenRes.status, code: typeof json?.error === 'string' ? json.error : undefined });
  }
  return { idToken: json.id_token, accessToken: json.access_token, refreshToken: json.refresh_token, expiresIn: json.expires_in };
}
