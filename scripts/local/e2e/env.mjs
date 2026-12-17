// Shared helpers of the end-to-end checks (feature 018, T-9). Not a test file.
// Black box: HTTP through the proxy like the browser, with the app's Origin. The AWS CLI is used only against the
// emulator (test.sh ran emu_env and emu_guard first) to create/delete the temporary user and to read the routes.
// Tokens and passwords never appear in an assertion message or a log line.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { login, callbackUrlFor } from '../lib/login.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));

const need = (n) => {
  const v = process.env[n];
  if (!v) throw new Error(`${n} is not set - run these checks with: bash scripts/local/test.sh (make local-test)`);
  return v;
};

function readEnvFile(file) {
  const out = {};
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const i = raw.indexOf('=');
    if (i > 0) out[raw.slice(0, i).trim()] = raw.slice(i + 1).trim();
  }
  return out;
}

export function loadEnv() {
  const ids = readEnvFile(need('E2E_ENV_FILE'));
  const logins = JSON.parse(fs.readFileSync(need('E2E_LOGINS_FILE'), 'utf8'));
  const proxyPort = Number(need('E2E_PROXY_PORT'));
  const appDir = need('E2E_APP_DIR');
  return {
    proxyPort,
    apiPort: Number(need('E2E_API_PORT')),
    expoPort: Number(need('E2E_EXPO_PORT')),
    emulatorPort: Number(need('E2E_EMULATOR_PORT')),
    proxyUrl: `http://localhost:${proxyPort}`,
    appOrigin: need('E2E_APP_ORIGIN'),
    appDir,
    apiLog: path.join(appDir, 'api.log'),
    routesFile: need('E2E_ROUTES_FILE'),
    gatewayUrl: fs.readFileSync(need('E2E_GATEWAY_FILE'), 'utf8').trim(),
    ids: {
      table: ids.TABLE_NAME,
      bucket: ids.IMAGE_BUCKET,
      userPool: ids.USER_POOL_ID,
      adminPool: ids.ADMIN_POOL_ID,
      userClient: ids.USER_POOL_CLIENT_ID,
      adminClient: ids.ADMIN_POOL_CLIENT_ID,
    },
    logins,
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- HTTP ----------

// One request with full control of the headers (also Host, which fetch does not allow).
// opts: { token, origin (default: the app), headers, body (Buffer | string | object -> JSON), host, rawHeaders }
export function request(env, method, pathAndQuery, opts = {}) {
  return new Promise((resolve, reject) => {
    const headers = { accept: 'application/json' };
    const origin = opts.origin === undefined ? env.appOrigin : opts.origin;
    if (origin !== null) headers.origin = origin;
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let payload;
    if (opts.body !== undefined) {
      if (Buffer.isBuffer(opts.body) || typeof opts.body === 'string') payload = Buffer.from(opts.body);
      else {
        payload = Buffer.from(JSON.stringify(opts.body));
        headers['content-type'] = 'application/json';
      }
      headers['content-length'] = payload.length;
    }
    Object.assign(headers, opts.headers ?? {});
    if (opts.host !== undefined) headers.host = opts.host;
    const req = http.request({ host: '127.0.0.1', port: env.proxyPort, method, path: pathAndQuery, headers, agent: false, timeout: 30000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          buf,
          text: buf.toString('utf8'),
          json() {
            try { return JSON.parse(buf.toString('utf8')); } catch { return null; }
          },
        });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(payload);
  });
}

// ---------- logins ----------

export async function loginAs(env, role) {
  const l = env.logins[role];
  if (!l) throw new Error(`no login for ${role}`);
  const admin = role === 'admin';
  return login({
    proxyUrl: env.proxyUrl,
    clientId: admin ? env.ids.adminClient : env.ids.userClient,
    redirectUri: callbackUrlFor(admin ? 'admin' : 'user', env.appOrigin),
    username: l.email,
    password: l.password,
  });
}

export async function loginCredentials(env, pool, username, password) {
  const admin = pool === 'admin';
  return login({
    proxyUrl: env.proxyUrl,
    clientId: admin ? env.ids.adminClient : env.ids.userClient,
    redirectUri: callbackUrlFor(admin ? 'admin' : 'user', env.appOrigin),
    username,
    password,
  });
}

// Reads the claims of a JWT without verifying it (the gateway verifies). For the tests only.
export function claimsOf(jwt) {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
}

// ---------- AWS CLI (emulator only) ----------

export function assertEmulatorEnv(env) {
  const want = `https://127.0.0.1:${env.emulatorPort}`;
  if (process.env.AWS_ENDPOINT_URL !== want) throw new Error(`AWS_ENDPOINT_URL is not ${want}: refusing to call the AWS CLI`);
  for (const k of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE']) {
    if (process.env[k]) throw new Error(`${k} is set: refusing to call the AWS CLI`);
  }
}

// Runs `aws <args>`; resolves { code, stdout, stderr }. Never throws on a non-zero exit.
export function aws(env, args) {
  assertEmulatorEnv(env);
  return new Promise((resolve) => {
    execFile('aws', [...args, '--output', 'json'], { env: process.env, maxBuffer: 16 * 1024 * 1024, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

// Like aws() but fails with a message that has no secrets in it (stderr of the CLI does not contain passwords).
export async function awsOk(env, args) {
  const r = await aws(env, args);
  if (r.code !== 0) throw new Error(`aws ${args.slice(0, 2).join(' ')} failed: ${r.stderr.trim().split('\n').slice(-1)[0]}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

export const randomPassword = () => `Aa1${crypto.randomBytes(12).toString('hex')}`;

// Temporary user in the User Pool. Returns { email, password, sub }. `remove()` deletes it and its table items.
export async function createTempUser(env, registry) {
  const email = `e2e-${crypto.randomBytes(5).toString('hex')}@example.test`;
  const password = randomPassword();
  registry.users.add(email); // registered first: removed also when the creation fails halfway
  await awsOk(env, ['cognito-idp', 'admin-create-user', '--user-pool-id', env.ids.userPool, '--username', email,
    '--user-attributes', `Name=email,Value=${email}`, 'Name=email_verified,Value=true', '--message-action', 'SUPPRESS']);
  await awsOk(env, ['cognito-idp', 'admin-set-user-password', '--user-pool-id', env.ids.userPool, '--username', email, '--password', password, '--permanent']);
  return { email, password };
}

// Everything the checks create is registered here and removed in cleanup(), also after a failure.
export function createRegistry() {
  return { users: new Set(), subs: new Set(), events: new Set() };
}

async function deleteItem(env, pk, sk) {
  await aws(env, ['dynamodb', 'delete-item', '--table-name', env.ids.table, '--key', JSON.stringify({ PK: { S: pk }, SK: { S: sk } })]);
}

// Removes users (Cognito), their table items (profile, organizer request) and events. Returns problems found.
export async function cleanup(env, registry) {
  const problems = [];
  for (const id of registry.events) {
    const r = await aws(env, ['dynamodb', 'delete-item', '--table-name', env.ids.table, '--key', JSON.stringify({ PK: { S: `EVENT#${id}` }, SK: { S: 'META' } })]);
    if (r.code !== 0) problems.push(`event item ${id} not removed`);
  }
  registry.events.clear();
  for (const sub of registry.subs) {
    await deleteItem(env, `USER#${sub}`, 'PROFILE');
    await deleteItem(env, `USER#${sub}`, 'ORGREQ');
  }
  registry.subs.clear();
  for (const email of registry.users) {
    const r = await aws(env, ['cognito-idp', 'admin-delete-user', '--user-pool-id', env.ids.userPool, '--username', email]);
    if (r.code !== 0 && !/UserNotFound/i.test(r.stderr)) problems.push(`user ${email} not removed`);
  }
  registry.users.clear();
  return problems;
}

// Leftovers of an earlier crashed run (users e2e-*@example.test in the User Pool).
export async function sweepLeftovers(env) {
  const r = await aws(env, ['cognito-idp', 'list-users', '--user-pool-id', env.ids.userPool]);
  if (r.code !== 0) return 0;
  const users = (JSON.parse(r.stdout || '{"Users":[]}').Users ?? []).filter((u) => /^e2e-[0-9a-f]+@example\.test$/.test(u.Username));
  for (const u of users) {
    const sub = u.Attributes?.find((a) => a.Name === 'sub')?.Value;
    if (sub) {
      await deleteItem(env, `USER#${sub}`, 'PROFILE');
      await deleteItem(env, `USER#${sub}`, 'ORGREQ');
    }
    await aws(env, ['cognito-idp', 'admin-delete-user', '--user-pool-id', env.ids.userPool, '--username', u.Username]);
  }
  return users.length;
}

// ---------- API log ----------

export function apiLogSize(env) {
  try { return fs.statSync(env.apiLog).size; } catch { return 0; }
}

// Waits until the log grew beyond `size` (true) or the time is over (false).
export async function waitLogGrowth(env, size, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (apiLogSize(env) > size) return true;
    await sleep(150);
  }
  return false;
}

// ---------- data ----------

// All own events of the sample organizer (counts, types, cities, images).
export async function listMine(env, token) {
  const items = [];
  let cursor = '';
  for (let i = 0; i < 50; i++) {
    const res = await request(env, 'GET', `/me/events?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token });
    if (res.status !== 200) throw new Error(`GET /me/events answered ${res.status}`);
    const j = res.json();
    items.push(...(j?.items ?? []));
    cursor = j?.nextCursor;
    if (!cursor) return items;
  }
  throw new Error('too many pages');
}

export async function listPendingRequests(env, adminToken) {
  const items = [];
  let cursor = '';
  for (let i = 0; i < 50; i++) {
    const res = await request(env, 'GET', `/admin/organizer-requests?status=pending&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token: adminToken });
    if (res.status !== 200) throw new Error(`GET /admin/organizer-requests answered ${res.status}`);
    const j = res.json();
    items.push(...(j?.items ?? []));
    cursor = j?.nextCursor;
    if (!cursor) return items;
  }
  throw new Error('too many pages');
}

export const isFutureDate = (iso, now = Date.now()) => Number.isFinite(Date.parse(iso)) && Date.parse(iso) > now;

// ---------- route keys of the production module ----------

// [{ key, auth, authorizer }] parsed from the aws_apigatewayv2_route resources in routes.tf.
// authorizer is the name of the authorizer resource (users, admins) or null.
export function parseRoutesTf(text) {
  const out = [];
  const re = /resource\s+"aws_apigatewayv2_route"\s+"[^"]+"\s*\{([\s\S]*?)\n\}/g;
  for (const m of text.matchAll(re)) {
    const key = /route_key\s*=\s*"([^"]+)"/.exec(m[1])?.[1];
    const auth = /authorization_type\s*=\s*"([^"]+)"/.exec(m[1])?.[1];
    const authorizer = /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.([A-Za-z0-9_]+)\.id/.exec(m[1])?.[1] ?? null;
    if (key && auth) out.push({ key, auth, authorizer });
  }
  return out;
}

export const routeLines = (routes) => routes.map((r) => `${r.key} [${r.auth}] authorizer=${r.authorizer ?? 'none'}`).sort();
