import type { EventDetails } from '../../../api/types';
import {
  FIELD_ORDER,
  MAX_MENU,
  MAX_PRICES,
  emptyForm,
  fromEvent,
  toInput,
  validateForm,
  type FormState,
} from '../eventForm';

const now = new Date(2026, 5, 1, 12, 0);
const pad = (n: number) => String(n).padStart(2, '0');
const local = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const future = local(new Date(2026, 6, 18, 18, 0));
const future2 = local(new Date(2026, 6, 18, 23, 0));
const past = local(new Date(2026, 4, 1, 18, 0));

function valid(over: Partial<FormState> = {}): FormState {
  return {
    ...emptyForm(),
    title: 'Sommerfest',
    type: 'party',
    startsAt: future,
    street: 'Hauptstr. 1',
    zip: '70173',
    city: 'Stuttgart',
    lat: '48.78',
    lng: '9.18',
    ...over,
  };
}

const create = { mode: 'create' as const, now };
const edit = { mode: 'edit' as const, now };

describe('emptyForm', () => {
  it('defaults country to DE and lists to empty', () => {
    const f = emptyForm();
    expect(f.country).toBe('DE');
    expect(f.prices).toEqual([]);
    expect(f.menu).toEqual([]);
    expect(f.imageKeys).toEqual([]);
    expect(f.type).toBe('');
  });
});

describe('validateForm', () => {
  it('accepts a valid form', () => {
    expect(validateForm(valid(), create)).toBeNull();
  });

  it('exports field order and limits', () => {
    expect(FIELD_ORDER[0]).toBe('title');
    expect(MAX_PRICES).toBe(20);
    expect(MAX_MENU).toBe(100);
  });

  it('validates title 1-100 (trimmed, runes)', () => {
    expect(validateForm(valid({ title: '   ' }), create)?.field).toBe('title');
    expect(validateForm(valid({ title: 'a'.repeat(101) }), create)?.field).toBe('title');
    expect(validateForm(valid({ title: 'a'.repeat(100) }), create)).toBeNull();
    expect(validateForm(valid({ title: '🎉'.repeat(100) }), create)).toBeNull();
  });

  it('validates description <= 2000 and control characters', () => {
    expect(validateForm(valid({ description: 'x'.repeat(2001) }), create)?.field).toBe('description');
    expect(validateForm(valid({ description: 'a\nb' }), create)).toBeNull();
    expect(validateForm(valid({ description: 'a\u0007b' }), create)?.field).toBe('description');
    expect(validateForm(valid({ title: 'a\nb' }), create)?.field).toBe('title');
  });

  it('requires a valid type', () => {
    expect(validateForm(valid({ type: '' }), create)?.field).toBe('type');
  });

  it('validates startsAt required, valid, and not in the past on create only', () => {
    expect(validateForm(valid({ startsAt: '' }), create)?.field).toBe('startsAt');
    expect(validateForm(valid({ startsAt: 'x' }), create)?.field).toBe('startsAt');
    expect(validateForm(valid({ startsAt: past }), create)?.field).toBe('startsAt');
    expect(validateForm(valid({ startsAt: past }), edit)).toBeNull();
  });

  it('accepts German native date input', () => {
    expect(validateForm(valid({ startsAt: '18.07.2026 18:00' }), create)).toBeNull();
  });

  it('validates endsAt >= startsAt', () => {
    expect(validateForm(valid({ endsAt: future2 }), create)).toBeNull();
    expect(validateForm(valid({ endsAt: future }), create)).toBeNull();
    expect(validateForm(valid({ endsAt: past }), create)?.field).toBe('endsAt');
    expect(validateForm(valid({ endsAt: 'bad' }), create)?.field).toBe('endsAt');
  });

  it.each(['street', 'zip', 'city', 'country'] as const)('requires %s 1-100', (key) => {
    expect(validateForm(valid({ [key]: ' ' }), create)?.field).toBe(key);
    expect(validateForm(valid({ [key]: 'a'.repeat(101) }), create)?.field).toBe(key);
  });

  it('validates lat/lng ranges', () => {
    expect(validateForm(valid({ lat: '' }), create)?.field).toBe('lat');
    expect(validateForm(valid({ lat: '90.1' }), create)?.field).toBe('lat');
    expect(validateForm(valid({ lat: '-90' }), create)).toBeNull();
    expect(validateForm(valid({ lat: 'abc' }), create)?.field).toBe('lat');
    expect(validateForm(valid({ lng: '180.5' }), create)?.field).toBe('lng');
    expect(validateForm(valid({ lng: '-180' }), create)).toBeNull();
  });

  it('validates prices', () => {
    const rows = (n: number) => Array.from({ length: n }, () => ({ label: 'VVK', amount: '10' }));
    expect(validateForm(valid({ prices: rows(20) }), create)).toBeNull();
    expect(validateForm(valid({ prices: rows(21) }), create)?.field).toBe('prices');
    expect(validateForm(valid({ prices: [{ label: '', amount: '5' }] }), create)?.field).toBe('prices.0.label');
    expect(validateForm(valid({ prices: [{ label: 'a'.repeat(51), amount: '5' }] }), create)?.field).toBe(
      'prices.0.label',
    );
    expect(
      validateForm(valid({ prices: [{ label: 'ok', amount: '1' }, { label: 'x', amount: '' }] }), create)?.field,
    ).toBe('prices.1.amount');
    expect(validateForm(valid({ prices: [{ label: 'x', amount: '100.000,01' }] }), create)?.field).toBe(
      'prices.0.amount',
    );
    expect(validateForm(valid({ prices: [{ label: 'x', amount: '100.000,00' }] }), create)).toBeNull();
  });

  it('validates menu', () => {
    const rows = (n: number) => Array.from({ length: n }, () => ({ name: 'Bier', price: '' }));
    expect(validateForm(valid({ menu: rows(100) }), create)).toBeNull();
    expect(validateForm(valid({ menu: rows(101) }), create)?.field).toBe('menu');
    expect(validateForm(valid({ menu: [{ name: '', price: '' }] }), create)?.field).toBe('menu.0.name');
    expect(validateForm(valid({ menu: [{ name: 'a'.repeat(101), price: '' }] }), create)?.field).toBe(
      'menu.0.name',
    );
    expect(validateForm(valid({ menu: [{ name: 'x', price: 'abc' }] }), create)?.field).toBe('menu.0.price');
    expect(validateForm(valid({ menu: [{ name: 'x', price: '3,50' }] }), create)).toBeNull();
  });

  it('returns the first invalid field in form order with a German message', () => {
    const bad = valid({ title: '', type: '', lat: 'x', prices: [{ label: '', amount: '' }] });
    const err = validateForm(bad, create);
    expect(err?.field).toBe('title');
    expect(err?.message).toMatch(/Titel/);
    expect(validateForm({ ...bad, title: 'ok' }, create)?.field).toBe('type');
    expect(validateForm({ ...bad, title: 'ok', type: 'club' }, create)?.field).toBe('lat');
    expect(validateForm({ ...bad, title: 'ok', type: 'club', lat: '1', lng: '2' }, create)?.field).toBe(
      'prices.0.label',
    );
  });
});

describe('toInput / fromEvent', () => {
  const event: EventDetails = {
    id: 'e1',
    title: 'Sommerfest',
    description: 'Mit DJ\nund Grill',
    type: 'festival',
    startsAt: new Date(2026, 6, 18, 18, 0).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    endsAt: new Date(2026, 6, 19, 2, 0).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    address: { street: 'Hauptstr. 1', zip: '70173', city: 'Stuttgart', country: 'DE' },
    location: { lat: 48.7758, lng: 9.1829 },
    prices: [
      { label: 'Vorverkauf', amount: 1050, currency: 'EUR' },
      { label: 'Abendkasse', amount: 1500, currency: 'EUR' },
    ],
    menu: [{ name: 'Bier', price: { amount: 350, currency: 'EUR' } }, { name: 'Wasser' }],
    imageKeys: ['images/a.jpg'],
    createdAt: '2026-05-01T10:00:00Z',
    updatedAt: '2026-05-01T10:00:00Z',
  };

  it('round-trips an event to the same editable fields', () => {
    const form = fromEvent(event);
    expect(form.imageKeys).toEqual(['images/a.jpg']);
    expect(form.prices[0]).toEqual({ label: 'Vorverkauf', amount: '10,50' });
    expect(form.menu[1]).toEqual({ name: 'Wasser', price: '' });
    expect(validateForm(form, edit)).toBeNull();
    const { id, imageKeys, createdAt, updatedAt, ...editable } = event;
    void id;
    void imageKeys;
    void createdAt;
    void updatedAt;
    expect(toInput(form)).toEqual(editable);
  });

  it('trims, omits empty description/endsAt and sends [] for empty lists', () => {
    const input = toInput(valid({ title: '  Party  ', description: '   ', endsAt: '' }));
    expect(input).not.toHaveProperty('description');
    expect(input).not.toHaveProperty('endsAt');
    expect(input.title).toBe('Party');
    expect(input.prices).toEqual([]);
    expect(input.menu).toEqual([]);
    expect(input.location).toEqual({ lat: 48.78, lng: 9.18 });
    expect(input.address.country).toBe('DE');
  });

  it('converts amounts to cents with EUR', () => {
    const input = toInput(
      valid({ prices: [{ label: ' VVK ', amount: '10,5' }], menu: [{ name: 'Bier', price: '1.234,50' }] }),
    );
    expect(input.prices).toEqual([{ label: 'VVK', amount: 1050, currency: 'EUR' }]);
    expect(input.menu).toEqual([{ name: 'Bier', price: { amount: 123450, currency: 'EUR' } }]);
  });
});
