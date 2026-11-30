import { EVENT_TYPES, type EventDetails, type EventInput, type EventType } from '../../api/types';
import { deInputToIso, isoToLocalInput, localInputToIso } from './datetime';
import { formatEuroInput, parseEuro } from './money';

export const MAX_PRICES = 20;
export const MAX_MENU = 100;

export type PriceRow = { label: string; amount: string };
export type MenuRow = { name: string; price: string };

export type FormState = {
  title: string;
  description: string;
  type: '' | EventType;
  /** "YYYY-MM-DDTHH:mm" local (web); "TT.MM.JJJJ HH:MM" is accepted too (native). */
  startsAt: string;
  endsAt: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  lat: string;
  lng: string;
  prices: PriceRow[];
  menu: MenuRow[];
  imageKeys: string[];
};

export const FIELD_ORDER = [
  'title',
  'description',
  'type',
  'startsAt',
  'endsAt',
  'street',
  'zip',
  'city',
  'country',
  'lat',
  'lng',
  'prices',
  'menu',
] as const;

export type BaseFieldKey = (typeof FIELD_ORDER)[number];
export type FieldKey =
  | BaseFieldKey
  | `prices.${number}.label`
  | `prices.${number}.amount`
  | `menu.${number}.name`
  | `menu.${number}.price`;

export type FormError = { field: FieldKey; message: string };

export function emptyForm(): FormState {
  return {
    title: '',
    description: '',
    type: '',
    startsAt: '',
    endsAt: '',
    street: '',
    zip: '',
    city: '',
    country: 'DE',
    lat: '',
    lng: '',
    prices: [],
    menu: [],
    imageKeys: [],
  };
}

export function fromEvent(e: EventDetails): FormState {
  return {
    title: e.title,
    description: e.description ?? '',
    type: e.type,
    startsAt: isoToLocalInput(e.startsAt),
    endsAt: e.endsAt ? isoToLocalInput(e.endsAt) : '',
    street: e.address.street,
    zip: e.address.zip,
    city: e.address.city,
    country: e.address.country,
    lat: String(e.location.lat),
    lng: String(e.location.lng),
    prices: e.prices.map((p) => ({ label: p.label, amount: formatEuroInput(p.amount) })),
    menu: e.menu.map((m) => ({ name: m.name, price: m.price ? formatEuroInput(m.price.amount) : '' })),
    imageKeys: [...e.imageKeys],
  };
}

function toIso(value: string): string | null {
  return localInputToIso(value) ?? deInputToIso(value);
}

function toNumber(value: string): number | null {
  const s = value.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Converts a (validated) form into the API body. Call validateForm first. */
export function toInput(s: FormState): EventInput {
  const description = s.description.trim();
  const endsAt = s.endsAt.trim() ? toIso(s.endsAt) : null;
  const input: EventInput = {
    title: s.title.trim(),
    type: s.type as EventType,
    startsAt: toIso(s.startsAt) ?? '',
    address: {
      street: s.street.trim(),
      zip: s.zip.trim(),
      city: s.city.trim(),
      country: s.country.trim(),
    },
    location: { lat: toNumber(s.lat) ?? Number.NaN, lng: toNumber(s.lng) ?? Number.NaN },
    prices: s.prices.map((p) => ({
      label: p.label.trim(),
      amount: parseEuro(p.amount) ?? Number.NaN,
      currency: 'EUR',
    })),
    menu: s.menu.map((m) => {
      const name = m.name.trim();
      return m.price.trim()
        ? { name, price: { amount: parseEuro(m.price) ?? Number.NaN, currency: 'EUR' } }
        : { name };
    }),
  };
  if (description) input.description = description;
  if (endsAt) input.endsAt = endsAt;
  return input;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
// eslint-disable-next-line no-control-regex
const CONTROL_NO_NL = /[\u0000-\u001F\u007F-\u009F]/;

const len = (s: string) => [...s].length;

function checkText(
  raw: string,
  min: number,
  max: number,
  label: string,
  opts: { allowNewline?: boolean } = {},
): string | null {
  const v = raw.trim();
  if (opts.allowNewline ? CONTROL.test(v) : CONTROL_NO_NL.test(v)) {
    return `${label}: Steuerzeichen sind nicht erlaubt.`;
  }
  const n = len(v);
  if (n < min) return `${label} ist erforderlich.`;
  if (n > max) return `${label} darf höchstens ${max} Zeichen lang sein.`;
  return null;
}

export function validateForm(
  s: FormState,
  opts: { mode: 'create' | 'edit'; now: Date },
): FormError | null {
  const fail = (field: FieldKey, message: string): FormError => ({ field, message });
  let msg: string | null;

  if ((msg = checkText(s.title, 1, 100, 'Titel'))) return fail('title', msg);
  if ((msg = checkText(s.description, 0, 2000, 'Beschreibung', { allowNewline: true }))) {
    return fail('description', msg);
  }
  if (!(EVENT_TYPES as readonly string[]).includes(s.type)) return fail('type', 'Bitte wähle eine Art aus.');

  let startMs: number | null = null;
  const startIso = s.startsAt.trim() ? toIso(s.startsAt) : null;
  if (!s.startsAt.trim()) return fail('startsAt', 'Beginn ist erforderlich.');
  if (!startIso) return fail('startsAt', 'Bitte gib ein gültiges Datum mit Uhrzeit an.');
  startMs = new Date(startIso).getTime();
  if (opts.mode === 'create' && startMs < opts.now.getTime()) {
    return fail('startsAt', 'Der Beginn darf nicht in der Vergangenheit liegen.');
  }

  if (s.endsAt.trim()) {
    const endIso = toIso(s.endsAt);
    if (!endIso) return fail('endsAt', 'Bitte gib ein gültiges Datum mit Uhrzeit an.');
    if (new Date(endIso).getTime() < startMs) {
      return fail('endsAt', 'Das Ende darf nicht vor dem Beginn liegen.');
    }
  }

  if ((msg = checkText(s.street, 1, 100, 'Straße'))) return fail('street', msg);
  if ((msg = checkText(s.zip, 1, 100, 'PLZ'))) return fail('zip', msg);
  if ((msg = checkText(s.city, 1, 100, 'Ort'))) return fail('city', msg);
  if ((msg = checkText(s.country, 1, 100, 'Land'))) return fail('country', msg);

  const lat = toNumber(s.lat);
  if (lat === null || lat < -90 || lat > 90) {
    return fail('lat', 'Der Breitengrad muss eine Zahl zwischen −90 und 90 sein.');
  }
  const lng = toNumber(s.lng);
  if (lng === null || lng < -180 || lng > 180) {
    return fail('lng', 'Der Längengrad muss eine Zahl zwischen −180 und 180 sein.');
  }

  if (s.prices.length > MAX_PRICES) return fail('prices', `Höchstens ${MAX_PRICES} Preise sind erlaubt.`);
  for (let i = 0; i < s.prices.length; i++) {
    const p = s.prices[i];
    if ((msg = checkText(p.label, 1, 50, 'Bezeichnung'))) return fail(`prices.${i}.label`, msg);
    if (parseEuro(p.amount) === null) {
      return fail(`prices.${i}.amount`, 'Bitte gib einen Betrag zwischen 0 und 100.000,00 € an.');
    }
  }

  if (s.menu.length > MAX_MENU) return fail('menu', `Höchstens ${MAX_MENU} Einträge sind erlaubt.`);
  for (let i = 0; i < s.menu.length; i++) {
    const m = s.menu[i];
    if ((msg = checkText(m.name, 1, 100, 'Name'))) return fail(`menu.${i}.name`, msg);
    if (m.price.trim() && parseEuro(m.price) === null) {
      return fail(`menu.${i}.price`, 'Bitte gib einen Betrag zwischen 0 und 100.000,00 € an.');
    }
  }

  return null;
}
