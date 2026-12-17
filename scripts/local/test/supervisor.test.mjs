// Offline tests of scripts/local/supervisor.mjs (feature 018, T-6; AC-1, AC-2, AC-8, AC-12).
// Dummy node children (with grandchildren) stand in for API, proxy and Expo. No Docker, no network.
// The stop is triggered inside the harness with process.emit('SIGINT'): the same handler runs as for a
// real signal, which cannot be sent to a Windows process from here. Real signals are tried by hand (T-6 report).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { baseEnv, childSpecs, loadSettings, formatSummary } from '../supervisor.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUPERVISOR_URL = pathToFileURL(path.join(HERE, '..', 'supervisor.mjs')).href;
const PASSWORD = 'Zq9SecretPassw0rdMarker';

const CHILD = `
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const [,, name, dir, mode, gc] = process.argv;
fs.writeFileSync(dir + '/' + name + '.pid', String(process.pid));
console.log(name + ' starting');
if (gc === 'grandchild') {
  const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  fs.writeFileSync(dir + '/' + name + '.gpid', String(g.pid));
}
if (mode === 'never-ready') console.log(name + ' is stuck on purpose');
else setTimeout(() => fs.writeFileSync(dir + '/' + name + '.ready', '1'), 100);
if (mode === 'crash') setTimeout(() => { console.log(name + ' fatal: boom'); process.exit(3); }, 1200);
setInterval(() => {}, 1000);
`;

const CLEANUP = `
import fs from 'node:fs';
const [,, dir, delay] = process.argv;
const alive = [];
for (const f of fs.readdirSync(dir)) {
  if (!/\\.g?pid$/.test(f)) continue;
  const pid = Number(fs.readFileSync(dir + '/' + f, 'utf8'));
  try { process.kill(pid, 0); alive.push(f); } catch {}
}
await new Promise((r) => setTimeout(r, Number(delay)));
fs.writeFileSync(dir + '/cleanup.done', 'alive=' + alive.join(','));
`;

const HARNESS = `
import fs from 'node:fs';
import { supervise, formatSummary } from ${JSON.stringify(SUPERVISOR_URL)};
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const children = spec.children.map((c) => ({
  ...c,
  env: { ...process.env },
  ready: { timeoutMs: c.readyTimeoutMs ?? 5000, label: c.name + ' ready file', check: async () => fs.existsSync(c.readyFile) },
}));
const s = { appOrigin: 'http://localhost:8081', proxyPort: 8082, apiPort: 8083, emulatorPort: 9297, appDir: spec.dir };
const readLogins = () => { try { return JSON.parse(fs.readFileSync(spec.dir + '/logins.json', 'utf8')); } catch { return null; } };
let go;
const started = supervise({
  children,
  removeFiles: [spec.dir + '/logins.json'],
  emulatorOwned: spec.owned,
  cleanup: spec.cleanup,
  graceMs: 500,
  logViaPipe: spec.logViaPipe,
  pollMs: 50,
  afterProxyReady: spec.hook ? async () => {
    fs.appendFileSync(spec.dir + '/hook.log', 'hook ' + children.map((c) => fs.existsSync(c.readyFile)).join(',') + '\\n');
    if (spec.hook === 'fail') throw new Error('seed failed: step 3');
  } : undefined,
  summary: (sec) => { fs.writeFileSync(spec.dir + '/summary.done', '1'); return formatSummary(s, readLogins(), sec); },
});
if (spec.stopAfterStart) {
  const t = setInterval(() => {
    if (!fs.existsSync(spec.dir + '/summary.done')) return;
    clearInterval(t);
    setTimeout(() => {
      process.emit('SIGINT');
      if (spec.secondSignal) setTimeout(() => process.emit('SIGINT'), 150);
    }, 100);
  }, 50);
}
process.exit(await started);
`;

function mkdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sup-'));
}

function readPid(dir, f) {
  try { return Number(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; }
}

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// kills what a failed test may have left behind
function reap(dir) {
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (/\.g?pid$/.test(f)) { const p = readPid(dir, f); if (alive(p)) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } }
  }
}

function setup(over = {}) {
  const dir = mkdir();
  fs.writeFileSync(path.join(dir, 'child.mjs'), CHILD);
  fs.writeFileSync(path.join(dir, 'cleanup.mjs'), CLEANUP);
  fs.writeFileSync(path.join(dir, 'harness.mjs'), HARNESS);
  fs.writeFileSync(path.join(dir, 'logins.json'), JSON.stringify({ visitor: { email: 'visitor@example.test', password: PASSWORD } }));
  const mk = (name, mode = 'ok', gc = 'grandchild') => ({
    name,
    command: process.execPath,
    args: [path.join(dir, 'child.mjs'), name, dir, mode, gc],
    cwd: dir,
    logFile: name === 'expo' ? undefined : path.join(dir, `${name}.log`),
    readyFile: path.join(dir, `${name}.ready`),
  });
  const spec = {
    dir,
    owned: false,
    stopAfterStart: true,
    children: [mk('api'), mk('proxy'), mk('expo')],
    cleanup: { command: process.execPath, args: [path.join(dir, 'cleanup.mjs'), dir, '300'] },
    ...over,
  };
  return { dir, spec, mk };
}

function run(dir, spec, timeoutMs = 30000) {
  fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec));
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(dir, 'harness.mjs'), path.join(dir, 'spec.json')], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`harness timed out\n${stdout}\n${stderr}`)); }, timeoutMs);
    p.on('exit', (code) => { clearTimeout(t); resolve({ code, stdout, stderr }); });
  });
}

const names = ['api', 'proxy', 'expo'];
const allPids = (dir) => names.flatMap((n) => [readPid(dir, `${n}.pid`), readPid(dir, `${n}.gpid`)]).filter(Boolean);

test('stop: every child and grandchild is gone, a foreign emulator is kept, logins.json is deleted', async () => {
  const { dir, spec } = setup({ owned: false });
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const pids = allPids(dir);
    assert.equal(pids.length, 6, 'three children and three grandchildren were started');
    for (const p of pids) assert.equal(alive(p), false, `pid ${p} still alive`);
    assert.equal(fs.existsSync(path.join(dir, 'cleanup.done')), false, 'emulator cleanup must not run for a foreign emulator');
    assert.equal(fs.existsSync(path.join(dir, 'logins.json')), false);
    assert.match(r.stdout, /keeps running/);
    assert.match(r.stdout, /Test logins/);
  } finally { reap(dir); }
});

test('stop: an emulator started by this run is removed after the children are gone', async () => {
  const { dir, spec } = setup({ owned: true });
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(fs.readFileSync(path.join(dir, 'cleanup.done'), 'utf8'), 'alive=', 'children must be gone before the emulator cleanup runs');
    for (const p of allPids(dir)) assert.equal(alive(p), false);
  } finally { reap(dir); }
});

test('a second Ctrl+C does not abort the cleanup', async () => {
  const { dir, spec } = setup({ owned: true, secondSignal: true });
  spec.cleanup.args[2] = dir;
  spec.cleanup.args[3] = '800';
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.ok(fs.existsSync(path.join(dir, 'cleanup.done')), 'cleanup finished');
    assert.match(r.stdout, /already stopping/);
  } finally { reap(dir); }
});

test('failed readiness: log path and last lines are printed, everything is ended, exit code 1', async () => {
  const { dir, spec, mk } = setup({ owned: true, stopAfterStart: false });
  spec.children[1] = { ...mk('proxy', 'never-ready'), readyTimeoutMs: 1200 };
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /proxy not ready after/);
    assert.match(r.stderr, /proxy\.log/);
    assert.match(r.stderr, /proxy is stuck on purpose/);
    for (const p of allPids(dir)) assert.equal(alive(p), false, `pid ${p} still alive`);
    assert.equal(fs.readFileSync(path.join(dir, 'cleanup.done'), 'utf8'), 'alive=');
    assert.equal(fs.existsSync(path.join(dir, 'summary.done')), false, 'no summary after a failed start');
  } finally { reap(dir); }
});

test('crashed child after the start: the others and their grandchildren are ended, exit code 1', async () => {
  const { dir, spec, mk } = setup({ owned: false, stopAfterStart: false });
  spec.children[2] = mk('expo', 'crash');
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /expo stopped unexpectedly/);
    assert.match(r.stderr, /expo fatal: boom/);
    for (const p of allPids(dir)) assert.equal(alive(p), false, `pid ${p} still alive`);
    assert.equal(fs.existsSync(path.join(dir, 'cleanup.done')), false);
  } finally { reap(dir); }
});

test('a program that cannot be started fails the start and removes the owned emulator', async () => {
  const { dir, spec } = setup({ owned: true, stopAfterStart: false });
  spec.children[0] = { ...spec.children[0], command: path.join(dir, 'does-not-exist.exe') };
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /api could not be started|api exited during start/);
    assert.ok(fs.existsSync(path.join(dir, 'cleanup.done')));
    for (const p of allPids(dir)) assert.equal(alive(p), false);
  } finally { reap(dir); }
});

test('seed hook: runs once API and proxy are ready, before the summary; a failure stops the start', async () => {
  let t = setup({ hook: 'ok' });
  try {
    const r = await run(t.dir, t.spec);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(fs.readFileSync(path.join(t.dir, 'hook.log'), 'utf8'), /^hook true,true,/);
  } finally { reap(t.dir); }
  t = setup({ hook: 'fail', stopAfterStart: false, owned: true });
  try {
    const r = await run(t.dir, t.spec);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /seed failed: step 3/);
    assert.equal(fs.existsSync(path.join(t.dir, 'summary.done')), false);
    for (const p of allPids(t.dir)) assert.equal(alive(p), false);
    assert.ok(fs.existsSync(path.join(t.dir, 'cleanup.done')));
  } finally { reap(t.dir); }
});

test('no password in any log file; the logins appear only on the terminal', async () => {
  const { dir, spec } = setup();
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(PASSWORD));
    for (const f of fs.readdirSync(dir)) {
      if (!/\.log$/.test(f)) continue;
      assert.equal(fs.readFileSync(path.join(dir, f), 'utf8').includes(PASSWORD), false, `${f} contains the password`);
    }
    assert.equal(r.stderr.includes(PASSWORD), false);
  } finally { reap(dir); }
});

// ---------- hidden console on Windows ----------

// The child starts a console program (powershell) WITHOUT windowsHide, like Expo's workers do. If the child had
// no console (DETACHED_PROCESS), Windows would give that program a new visible console window. The program
// reports its console window handle and whether it is visible; with the hidden console of the child there is none.
const PROBE_CHILD = `
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const [,, name, dir] = process.argv;
fs.writeFileSync(dir + '/' + name + '.pid', String(process.pid));
const ps = \`
Add-Type -Namespace W -Name N -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);'
$h = [W.N]::GetConsoleWindow()
$v = $false
if ($h -ne [System.IntPtr]::Zero) { $v = [W.N]::IsWindowVisible($h) }
Set-Content -Path '\${dir}/probe.out' -Value ('hwnd=' + $h.ToInt64() + ' visible=' + $v)
\`;
spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
setInterval(() => {}, 1000);
`;

test('Windows: console programs started by a child get no visible console window', { skip: process.platform !== 'win32' }, async () => {
  const { dir, spec, mk } = setup({ owned: false, stopAfterStart: false });
  fs.writeFileSync(path.join(dir, 'probe-child.mjs'), PROBE_CHILD);
  const api = mk('api', 'ok', 'none');
  api.args = [path.join(dir, 'probe-child.mjs'), 'api', dir];
  api.readyFile = path.join(dir, 'probe.out');
  spec.children = [api];
  spec.stopAfterStart = true;
  try {
    const r = await run(dir, spec, 60000);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const m = /hwnd=(\d+) visible=(\w+)/.exec(fs.readFileSync(path.join(dir, 'probe.out'), 'utf8'));
    assert.ok(m, 'probe printed its result');
    assert.equal(m[2], 'False', `a visible console window (hwnd ${m[1]}) was opened for a console program of a supervised child`);
  } finally { reap(dir); }
});

test('log files written by the supervisor (pipe mode): appended, mode kept, last lines printed after a crash', async () => {
  const { dir, spec, mk } = setup({ owned: false, stopAfterStart: false });
  spec.logViaPipe = true;
  spec.children[0] = { ...mk('api', 'crash'), logFile: path.join(dir, 'api.log') };
  fs.writeFileSync(path.join(dir, 'api.log'), 'old line\n');
  try {
    const r = await run(dir, spec);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /api stopped unexpectedly/);
    assert.match(r.stderr, /api fatal: boom/);
    const log = fs.readFileSync(path.join(dir, 'api.log'), 'utf8');
    assert.match(log, /^old line\napi starting\n/);
    assert.match(log, /api fatal: boom/);
    for (const p of allPids(dir)) assert.equal(alive(p), false, `pid ${p} still alive`);
  } finally { reap(dir); }
});

// ---------- pure functions ----------

const ENV = {
  PATH: '/usr/bin',
  LOCAL_REPO_ROOT: path.resolve(HERE, '..', '..', '..'),
  LOCAL_APP_DIR: '/tmp/app-9297',
  LOCAL_API_BIN: '/tmp/app-9297/api',
  LOCAL_EMULATOR_OWNED: '1',
  EMULATOR_PORT: '9297',
  USER_POOL_CLIENT_ID: 'userclient1',
  ADMIN_POOL_CLIENT_ID: 'adminclient2',
  AWS_ENDPOINT_URL: 'https://127.0.0.1:9297',
  AWS_SHARED_CREDENTIALS_FILE: '/tmp/creds',
  AWS_CA_BUNDLE: '/tmp/ca.pem',
  AWS_REGION: 'eu-central-1',
  EMU_ENDPOINT: 'https://127.0.0.1:9297',
  EMU_CA_FILE: '/tmp/ca.pem',
  EMU_CREDENTIALS_FILE: '/tmp/creds',
  GATEWAY_URL: 'https://127.0.0.1:9300',
  API_URL: 'http://127.0.0.1:8083',
  IMAGE_BUCKET: 'bucket',
  TABLE_NAME: 'table',
  USER_POOL_ID: 'eu-central-1_u',
  ADMIN_POOL_ID: 'eu-central-1_a',
  APP_ORIGIN: 'http://localhost:8081',
  EXPO_PUBLIC_API_URL: 'https://personal.example.com',
  EXPO_PUBLIC_CLOUDFRONT_DOMAIN: 'd111.cloudfront.net',
  CI: '1',
};

test('Expo gets no AWS or emulator settings and sets every EXPO_PUBLIC_* value itself', () => {
  const [api, proxy, expo] = childSpecs(loadSettings(ENV), ENV);
  assert.deepEqual(Object.keys(expo.env).filter((k) => /^(AWS_|EMU_|LOCAL_|TABLE_NAME|IMAGE_BUCKET|.*POOL_ID|GATEWAY_URL|API_URL)/i.test(k)), []);
  assert.equal(expo.env.EXPO_PUBLIC_USE_MOCKS, 'false');
  assert.equal(expo.env.EXPO_PUBLIC_API_URL, 'http://localhost:8082');
  assert.equal(expo.env.EXPO_PUBLIC_COGNITO_USER_DOMAIN, 'http://localhost:8082');
  assert.equal(expo.env.EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN, 'http://localhost:8082');
  assert.equal(expo.env.EXPO_PUBLIC_IMAGE_BASE_URL, 'http://localhost:8082');
  assert.equal(expo.env.EXPO_PUBLIC_COGNITO_USER_CLIENT_ID, 'userclient1');
  assert.equal(expo.env.EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID, 'adminclient2');
  assert.equal(expo.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN, '');
  assert.equal(expo.env.EXPO_NO_TELEMETRY, '1');
  assert.equal(expo.env.BROWSER, 'none');
  assert.equal('CI' in expo.env, false, 'CI would turn off hot reload');
  assert.deepEqual(expo.args.slice(1), ['start', '--web', '--localhost', '--port', '8081']);
  assert.equal(api.env.LISTEN_HOST, '127.0.0.1');
  assert.equal(api.env.PORT, '8083');
  assert.equal(api.env.AWS_ENDPOINT_URL, 'https://127.0.0.1:9297');
  assert.equal(api.env.TABLE_NAME, 'table');
  assert.equal(api.env.EXPO_PUBLIC_API_URL, undefined);
  assert.equal(proxy.env.EMU_CREDENTIALS_FILE, '/tmp/creds');
  assert.equal(proxy.env.LOCAL_PROXY_PORT, '8082');
  assert.equal(proxy.env.AWS_ENDPOINT_URL, undefined, 'the proxy reads the credentials file itself');
  assert.equal(proxy.env.API_URL, 'http://127.0.0.1:8083');
});

test('baseEnv drops the settings of this tool and keeps the rest', () => {
  const e = baseEnv({ PATH: 'p', SystemRoot: 'C:\\Windows', aws_secret_access_key: 'x', Ci: '1', Expo_Public_X: '1', NO_COLOR: '1' });
  assert.deepEqual(Object.keys(e).sort(), ['PATH', 'SystemRoot']);
});

test('loadSettings rejects missing values and equal ports', () => {
  assert.throws(() => loadSettings({ ...ENV, USER_POOL_CLIENT_ID: '' }), /USER_POOL_CLIENT_ID is not set/);
  assert.throws(() => loadSettings({ ...ENV, LOCAL_PROXY_PORT: '8081' }), /must differ/);
  assert.throws(() => loadSettings({ ...ENV, LOCAL_API_PORT: 'abc' }), /LOCAL_API_PORT is invalid/);
  assert.equal(loadSettings({ ...ENV, LOCAL_EMULATOR_OWNED: '0' }).owned, false);
});

test('formatSummary prints URL, logins and the stop hint', () => {
  const s = loadSettings(ENV);
  const txt = formatSummary(s, { admin: { email: 'admin@example.test', password: 'pw1' }, visitor: { email: 'visitor@example.test', password: 'pw2' } }, 7);
  assert.match(txt, /http:\/\/localhost:8081/);
  assert.match(txt, /visitor@example\.test\s+pw2/);
  assert.match(txt, /admin@example\.test\s+pw1/);
  assert.match(txt, /Ctrl\+C/);
  assert.match(txt, /started in 7s: 0s preparation, 7s processes/);
});
