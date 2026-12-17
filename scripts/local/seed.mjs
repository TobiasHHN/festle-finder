// Sample data for the local app (feature 018, T-8). Called by the supervisor once API and proxy are ready.
// Everything goes through the public proxy with the Origin of the app, the way the app does it:
//   sign in (visitor, organizer, applicant, admin) -> profiles -> organizer request, approval, new sign-in
//   -> applicant's request stays pending -> 12 events -> one image (upload, then PUT with imageKeys).
// A second run on the same emulator finds what exists (profile, request, events by title, image) and only
// creates what is missing. Built-in modules only. Never logs tokens or passwords.
import zlib from 'node:zlib';
import { login, callbackUrlFor } from './lib/login.mjs';

export class SeedError extends Error {
  constructor(step, detail) {
    super(`seed failed at step "${step}": ${detail}`);
    this.name = 'SeedError';
    this.step = step;
  }
}

const TZ = 'Europe/Berlin';
const DAY_MS = 24 * 3600 * 1000;
export const IMAGE_EVENT_TITLE = 'Seenachtsparty am Hafen';
export const IMAGE_SIZE = { width: 640, height: 360 };

// ---------- time (Europe/Berlin wall clock, daylight saving included) ----------

export function berlinParts(date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

// UTC instant of the Berlin wall time y-m-d h:mi (m is 1-based; overflowing days roll over the calendar).
export function berlinWallToUtc(y, m, d, h, mi) {
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let guess = wall;
  for (let i = 0; i < 3; i++) { // offset depends on the instant itself; two rounds settle it
    const bp = berlinParts(new Date(guess));
    const shown = Date.UTC(bp.y, bp.m - 1, bp.d, bp.h, bp.mi);
    const next = guess + (wall - shown);
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

const isoSec = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

// ---------- event data ----------

const A = (street, zip, city) => ({ street, zip, city, country: 'Deutschland' });
const eur = (amount) => ({ amount, currency: 'EUR' });

// day: days after today (Berlin), at least 2; weekday: the next Saturday (6) or Sunday (0) that starts at
// least 24 hours after now. `at` is the Berlin wall time, `hours` the duration.
const EVENT_DEFS = [
  {
    title: 'Seenachtsparty am Hafen', type: 'party', weekday: 6, at: '21:00', hours: 6,
    description: 'Die große Sommerparty direkt am Konstanzer Hafen. Zwei DJs spielen House, Pop und Klassiker der letzten Jahrzehnte, dazu gibt es Cocktails und kühle Getränke mit Blick auf den See. Einlass ab 21 Uhr, ab 18 Jahren.',
    address: A('Hafenstraße 12', '78462', 'Konstanz'), lat: 47.6578, lng: 9.1773,
    prices: [{ label: 'Abendkasse', ...eur(1000) }, { label: 'Vorverkauf', ...eur(800) }],
    menu: [{ name: 'Radler 0,5 l', price: eur(400) }, { name: 'Gin Tonic', price: eur(850) }, { name: 'Alkoholfreier Cocktail', price: eur(600) }],
  },
  {
    title: 'Jazz im Kreuzgang', type: 'concert', weekday: 0, at: '19:00', hours: 3,
    description: 'Ein ruhiger Sonntagabend mit dem Seequartett: Standards, Bossa Nova und eigene Stücke in der Atmosphäre eines historischen Kreuzgangs. Die Plätze sind nicht nummeriert, Getränke gibt es in der Pause.',
    address: A('Münsterplatz 5', '78462', 'Konstanz'), lat: 47.6624, lng: 9.1755,
    prices: [{ label: 'Normal', ...eur(1800) }, { label: 'Ermäßigt', ...eur(1200) }],
    menu: [{ name: 'Glas Weißwein', price: eur(500) }, { name: 'Mineralwasser', price: eur(250) }],
  },
  {
    title: 'Konstanzer Altstadtfest', type: 'street_fest', day: 9, at: '12:00', hours: 10,
    description: 'Musik auf drei Bühnen, Stände mit regionalen Spezialitäten und ein buntes Programm für Familien. Der Eintritt ist frei, die Altstadtgassen sind für den Verkehr gesperrt.',
    address: A('Marktstätte 1', '78462', 'Konstanz'), lat: 47.6603, lng: 9.1758,
    prices: [], menu: [{ name: 'Bratwurst im Brötchen', price: eur(450) }, { name: 'Flammkuchen', price: eur(900) }],
  },
  {
    title: 'Bodensee Beats Festival', type: 'festival', day: 16, at: '14:00', hours: 11,
    description: 'Elektronische Musik unter freiem Himmel: Sechs Acts, Foodtrucks und eine Chill-out-Wiese am Ufer. Bitte Sonnenschutz und feste Schuhe mitbringen. Zelten ist nicht möglich.',
    address: A('Seeweg 3', '78315', 'Radolfzell'), lat: 47.7366, lng: 8.9695,
    prices: [{ label: 'Tagesticket', ...eur(3900) }, { label: 'Frühbucher', ...eur(2900) }, { label: 'VIP', ...eur(8900) }],
    menu: [{ name: 'Pommes', price: eur(400) }, { name: 'Veganer Burger', price: eur(950) }, { name: 'Limonade', price: eur(350) }],
  },
  {
    title: 'Weinabend auf der Terrasse', type: 'other', day: 5, at: '18:30', hours: 4,
    description: 'Verkostung von sechs Weinen vom Bodensee mit kleinen Häppchen. Der Winzer erzählt zu jedem Wein etwas über Lage und Jahrgang. Begrenzte Plätze, bitte pünktlich kommen.',
    address: A('Uferpromenade 8', '88709', 'Meersburg'), lat: 47.6942, lng: 9.2706,
    prices: [{ label: 'Verkostung inkl. Häppchen', ...eur(2900) }], menu: [],
  },
  {
    title: 'Warehouse Nights', type: 'club', day: 3, at: '23:00', hours: 7,
    description: 'Techno und House auf zwei Floors in einer ehemaligen Lagerhalle. Resident-DJs und wechselnde Gäste, bis zum Morgengrauen. Einlass ab 18 Jahren, Ausweis bitte mitbringen.',
    address: A('Rummelsburger Straße 40', '10315', 'Berlin'), lat: 52.5013, lng: 13.4932,
    prices: [{ label: 'Eintritt', ...eur(1500) }], menu: [{ name: 'Club Mate', price: eur(400) }, { name: 'Bier 0,33 l', price: eur(450) }],
  },
  {
    title: 'Hafenkonzert in der Speicherstadt', type: 'concert', day: 12, at: '20:00', hours: 3,
    description: 'Das Kammerorchester Nordlicht spielt Werke von Grieg, Sibelius und Nielsen in einem umgebauten Speicher. Nach dem Konzert gibt es Gelegenheit zum Gespräch mit den Musikern.',
    address: A('Am Kaiserkai 20', '20457', 'Hamburg'), lat: 53.5415, lng: 9.9847,
    prices: [{ label: 'Kategorie A', ...eur(3500) }, { label: 'Kategorie B', ...eur(2500) }], menu: [],
  },
  {
    title: 'Biergartenparty an der Isar', type: 'party', day: 7, at: '19:00', hours: 5,
    description: 'Sommerabend im Biergarten mit Livemusik, Brezn und frisch gezapftem Bier. Bei schlechtem Wetter findet die Party im überdachten Bereich statt.',
    address: A('Isarauen 14', '81541', 'München'), lat: 48.1269, lng: 11.5895,
    prices: [], menu: [{ name: 'Helles 1 l', price: eur(980) }, { name: 'Obazda mit Brezn', price: eur(870) }],
  },
  {
    title: 'Südstadt Straßenfest', type: 'street_fest', day: 21, at: '11:00', hours: 9,
    description: 'Das Veedel feiert: Flohmarkt, Livebands, Stände der Anwohner und ein Kinderprogramm. Die Straße ist ab 10 Uhr gesperrt. Der Eintritt ist frei.',
    address: A('Elsaßstraße 30', '50677', 'Köln'), lat: 50.9246, lng: 6.9508,
    prices: [], menu: [{ name: 'Kölsch 0,2 l', price: eur(200) }, { name: 'Reibekuchen', price: eur(600) }],
  },
  {
    title: 'Kellerclub Elektro Special', type: 'club', day: 10, at: '22:30', hours: 6,
    description: 'Drum and Bass im Gewölbekeller: Drei Live-Sets und ein offenes DJ-Pult für Nachwuchstalente. Garderobe und Bar sind geöffnet.',
    address: A('Karl-Liebknecht-Straße 22', '04107', 'Leipzig'), lat: 51.3320, lng: 12.3730,
    prices: [{ label: 'Eintritt', ...eur(1200) }], menu: [{ name: 'Wasser', price: eur(300) }, { name: 'Longdrink', price: eur(750) }],
  },
  {
    title: 'Flohmarkt-Nacht am Schlossplatz', type: 'other', day: 45, at: '17:00', hours: 5,
    description: 'Trödel, Vinyl und Selbstgemachtes am Abend: Über 60 Stände, Livemusik und Streetfood. Anmeldung für Händler ist nicht nötig, der Eintritt ist frei.',
    address: A('Schlossplatz 2', '70173', 'Stuttgart'), lat: 48.7784, lng: 9.1800,
    prices: [], menu: [{ name: 'Currywurst', price: eur(550) }],
  },
  {
    title: 'Indie-Abend im Hinterhof', type: 'concert', day: 58, at: '20:00', hours: 4,
    description: 'Drei Bands aus der Berliner Indie-Szene spielen im Hinterhof einer Kneipe. Bei Regen wird in den Saal umgezogen. Kleine Bühne, große Stimmung.',
    address: A('Oderberger Straße 17', '10435', 'Berlin'), lat: 52.5434, lng: 13.4069,
    prices: [{ label: 'Abendkasse', ...eur(1400) }], menu: [{ name: 'Bier 0,33 l', price: eur(400) }],
  },
];

function nextWeekdayDate(now, weekday, at) {
  const t = berlinParts(now);
  const [h, mi] = at.split(':').map(Number);
  for (let n = 1; n <= 14; n++) {
    const day = new Date(Date.UTC(t.y, t.m - 1, t.d + n));
    if (day.getUTCDay() !== weekday) continue;
    const start = berlinWallToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, mi);
    if (start.getTime() >= now.getTime() + DAY_MS) return start;
  }
  throw new Error('no weekday slot found');
}

// The 12 events as the request bodies of POST /events, relative to `now`. Pure.
export function buildEvents(now) {
  const t = berlinParts(now);
  return EVENT_DEFS.map((def) => {
    let start;
    if (def.weekday !== undefined) start = nextWeekdayDate(now, def.weekday, def.at);
    else {
      const day = new Date(Date.UTC(t.y, t.m - 1, t.d + def.day));
      const [h, mi] = def.at.split(':').map(Number);
      start = berlinWallToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, mi);
    }
    const end = new Date(start.getTime() + def.hours * 3600 * 1000);
    return {
      title: def.title,
      description: def.description,
      type: def.type,
      startsAt: isoSec(start),
      endsAt: isoSec(end),
      address: { ...def.address },
      location: { lat: def.lat, lng: def.lng },
      prices: def.prices.map((p) => ({ ...p })),
      menu: def.menu.map((m) => ({ name: m.name, price: { ...m.price } })),
    };
  });
}

// ---------- image ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// RGB PNG with a diagonal gradient (dusk sky over the lake) in memory. Deterministic.
export function makePng(width = IMAGE_SIZE.width, height = IMAGE_SIZE.height) {
  const row = 1 + width * 3;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const v = y / (height - 1);
      const lake = v > 0.62;
      const r = lake ? 20 + 40 * u : 255 * (0.35 + 0.55 * v) * (0.7 + 0.3 * u);
      const g = lake ? 40 + 50 * (1 - v) : 60 + 90 * v * (1 - 0.5 * u);
      const b = lake ? 110 + 80 * (1 - v) : 150 + 70 * (1 - v);
      const o = y * row + 1 + x * 3;
      raw[o] = Math.min(255, Math.round(r));
      raw[o + 1] = Math.min(255, Math.round(g));
      raw[o + 2] = Math.min(255, Math.round(b));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- the seed ----------

const PROFILES = {
  visitor: { firstName: 'Lena', lastName: 'Besucherin' },
  organizer: { firstName: 'Max', lastName: 'Veranstalter' },
  applicant: { firstName: 'Anna', lastName: 'Bewerberin' },
};
const REQUEST_INPUT = {
  organizer: { displayName: 'Seeblick Events', contact: 'organizer@example.test', note: 'Beispieldaten für die lokale Entwicklung.' },
  applicant: { displayName: 'Nachtschicht Kollektiv', contact: 'applicant@example.test', note: 'Wir würden gern Veranstaltungen eintragen.' },
};

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// opts: { proxyUrl, appOrigin, userClientId, adminClientId, logins: {visitor, organizer, applicant, admin: {email, password}},
//         log?, fetchImpl?, loginImpl?, now?: () => Date, concurrency? }
// Resolves with a summary { events, created, requests: {...} }; throws SeedError naming the failed step.
export async function seed(opts) {
  const log = opts.log ?? ((m) => process.stdout.write(`${m}\n`));
  const say = (m) => log(`[seed] ${m}`);
  const f = opts.fetchImpl ?? fetch;
  const doLogin = opts.loginImpl ?? login;
  const concurrency = Math.min(opts.concurrency ?? 4, 4);
  const now = (opts.now ?? (() => new Date()))();
  const base = opts.proxyUrl.replace(/\/+$/, '');

  async function api(token, method, path, body, extra = {}) {
    const headers = { origin: opts.appOrigin, accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
    let init = { method, headers };
    if (body !== undefined) { headers['content-type'] = 'application/json'; init = { ...init, body: JSON.stringify(body) }; }
    let res;
    try {
      res = await f(`${base}${path}`, { ...init, ...extra });
    } catch (e) {
      return { status: 0, code: e?.cause?.code ?? 'network error', body: null, headers: new Headers() };
    }
    let json = null;
    const text = await res.text();
    if (text) { try { json = JSON.parse(text); } catch { json = null; } }
    return { status: res.status, code: json?.error?.code, body: json, headers: res.headers };
  }

  const fail = (step, res, what) => new SeedError(step, `${what ?? 'unexpected answer'}: HTTP ${res.status || 'no answer'}${res.code ? ` ${res.code}` : ''}`);
  function must(step, res, ok) {
    if (!ok.includes(res.status)) throw fail(step, res);
    return res;
  }
  async function step(name, fn) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof SeedError) throw e;
      throw new SeedError(name, String(e?.message ?? e).slice(0, 300));
    }
  }

  const signIn = (role) => step(`sign in ${role}`, async () => {
    const admin = role === 'admin';
    const l = opts.logins[role];
    if (!l) throw new Error(`no login for ${role}`);
    const t = await doLogin({
      proxyUrl: base, clientId: admin ? opts.adminClientId : opts.userClientId,
      redirectUri: callbackUrlFor(admin ? 'admin' : 'user', opts.appOrigin), username: l.email, password: l.password,
    });
    return t.idToken;
  });

  // 1. sign in
  const tokens = {};
  await mapLimit(['visitor', 'organizer', 'applicant', 'admin'], concurrency, async (role) => { tokens[role] = await signIn(role); });
  say('signed in: visitor, organizer, applicant, admin');

  // 2. profiles
  const subs = {};
  await mapLimit(['visitor', 'organizer', 'applicant'], concurrency, (role) => step(`profile ${role}`, async () => {
    const res = must(`profile ${role}`, await api(tokens[role], 'POST', '/users', PROFILES[role]), [200, 201]);
    say(`profile ${role}: ${res.status === 201 ? 'created' : 'kept'}`);
  }));

  const me = async (role) => {
    const res = must(`identity ${role}`, await api(tokens[role], 'GET', '/me'), [200]);
    return { sub: res.body?.sub, groups: res.body?.groups ?? [] };
  };

  // 3. organizer: request, approval, new sign-in
  const org = await step('organizer role', async () => {
    const m = await me('organizer');
    subs.organizer = m.sub;
    if (m.groups.includes('creator')) return 'kept';
    const mine = await api(tokens.organizer, 'GET', '/me/organizer-request');
    if (mine.status !== 200 && mine.status !== 404) throw fail('organizer request', mine);
    if (mine.status === 404 || mine.body?.status === 'rejected') {
      const c = await api(tokens.organizer, 'POST', '/organizer-requests', REQUEST_INPUT.organizer);
      must('organizer request', c, [201]);
    } else if (mine.body?.status !== 'pending' && mine.body?.status !== 'approved') {
      throw new SeedError('organizer request', `unknown status ${String(mine.body?.status).slice(0, 20)}`);
    }
    if (mine.body?.status !== 'approved') {
      must('approve organizer', await api(tokens.admin, 'POST', `/admin/organizer-requests/${encodeURIComponent(m.sub)}/approve`), [200]);
    }
    return 'approved';
  });
  tokens.organizer = await signIn('organizer');
  await step('organizer role', async () => {
    const m = await me('organizer');
    if (!m.groups.includes('creator')) throw new SeedError('organizer role', 'the token has no creator group after the approval');
  });
  say(`organizer: ${org === 'kept' ? 'already creator' : 'request approved by the admin, signed in again'}`);

  // 4. applicant: request stays pending (an existing request, even a decided one, is left as it is)
  const appl = await step('applicant request', async () => {
    const mine = await api(tokens.applicant, 'GET', '/me/organizer-request');
    if (mine.status === 200) return mine.body?.status ?? 'existing';
    if (mine.status !== 404) throw fail('applicant request', mine);
    const c = await api(tokens.applicant, 'POST', '/organizer-requests', REQUEST_INPUT.applicant);
    if (c.status === 409) return 'existing'; // pending or already approved in the meantime
    must('applicant request', c, [201]);
    return 'created';
  });
  say(`applicant request: ${appl === 'created' ? 'created, stays pending' : `kept (${appl})`}`);

  // 5. events
  const existing = await step('list own events', async () => {
    const items = [];
    let cursor = '';
    for (let i = 0; i < 50; i++) {
      const res = must('list own events', await api(tokens.organizer, 'GET', `/me/events?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), [200]);
      items.push(...(res.body?.items ?? []));
      cursor = res.body?.nextCursor;
      if (!cursor) return items;
    }
    throw new SeedError('list own events', 'too many pages');
  });
  const byTitle = new Map(existing.map((e) => [e.title, e]));
  const wanted = buildEvents(now);
  let created = 0;
  await mapLimit(wanted, concurrency, (ev) => step(`create event "${ev.title}"`, async () => {
    if (byTitle.has(ev.title)) return;
    const res = must(`create event "${ev.title}"`, await api(tokens.organizer, 'POST', '/events', ev), [201]);
    byTitle.set(ev.title, res.body);
    created++;
  }));
  say(`events: ${wanted.length} wanted, ${wanted.length - created} found, ${created} created`);

  // 6. one image
  const target = byTitle.get(IMAGE_EVENT_TITLE);
  let image = 'skipped';
  if (target && target.status !== 'deleted') {
    if (Array.isArray(target.imageKeys) && target.imageKeys.length > 0) image = 'kept';
    else {
      await step('image upload', async () => {
        const png = makePng();
        const up = must('image upload', await api(tokens.organizer, 'POST', '/uploads', { contentType: 'image/png', size: png.length }), [200]);
        const { key, url, fields } = up.body ?? {};
        if (typeof key !== 'string' || typeof url !== 'string' || !fields) throw new SeedError('image upload', 'unexpected upload answer');
        const form = new FormData();
        for (const [k, v] of Object.entries(fields)) form.append(k, v);
        form.append('file', new Blob([png], { type: 'image/png' }), 'cover.png'); // the file field comes last
        let post;
        try {
          post = await f(url, { method: 'POST', body: form, headers: { origin: opts.appOrigin } });
        } catch (e) {
          throw new SeedError('image upload', `storage not reachable (${e?.cause?.code ?? 'network error'})`);
        }
        await post.arrayBuffer().catch(() => {});
        if (post.status !== 204 && post.status !== 200 && post.status !== 201) throw new SeedError('image upload', `storage answered HTTP ${post.status}`);
        // PUT replaces the whole document: send every field again, plus imageKeys
        const body = {
          title: target.title, description: target.description, type: target.type, startsAt: target.startsAt, endsAt: target.endsAt,
          address: target.address, location: target.location, prices: target.prices ?? [], menu: target.menu ?? [], imageKeys: [key],
        };
        must('image attach', await api(tokens.organizer, 'PUT', `/events/${encodeURIComponent(target.id)}`, body), [200]);
        image = 'added';
      });
    }
  }
  say(`image: ${image}`);
  say('done');
  return { events: wanted.length, created, image, applicant: appl, organizer: org };
}
