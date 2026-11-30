import { validateRequest } from '../validateRequest';

const ok = { displayName: 'Anna Berg', contact: 'anna@example.com', note: '' };

describe('validateRequest (AC-9, 008 AC-2)', () => {
  it('accepts valid input', () => {
    expect(validateRequest(ok)).toEqual({});
    expect(validateRequest({ ...ok, note: 'Zeile 1\nZeile 2' })).toEqual({});
  });

  it('displayName: trimmed, 1..100', () => {
    expect(validateRequest({ ...ok, displayName: '   ' }).displayName).toBeTruthy();
    expect(validateRequest({ ...ok, displayName: 'a'.repeat(100) }).displayName).toBeUndefined();
    expect(validateRequest({ ...ok, displayName: 'a'.repeat(101) }).displayName).toBeTruthy();
    expect(validateRequest({ ...ok, displayName: `  ${'a'.repeat(100)}  ` }).displayName).toBeUndefined();
  });

  it('displayName: rejects control characters incl. newline', () => {
    expect(validateRequest({ ...ok, displayName: 'A\nB' }).displayName).toBeTruthy();
    expect(validateRequest({ ...ok, displayName: 'A\u0000B' }).displayName).toBeTruthy();
  });

  it('contact: plausible e-mail', () => {
    for (const bad of ['', 'anna', 'anna@', '@example.com', 'a@b', 'a@@b.de', 'a@b@c.de', 'a@.de', 'a@b.', 'a@b..de', 'a b@c.de']) {
      expect(validateRequest({ ...ok, contact: bad }).contact).toBeTruthy();
    }
    expect(validateRequest({ ...ok, contact: ' a@b.de ' }).contact).toBeUndefined();
  });

  it('contact: boundary 254/255', () => {
    const make = (n: number) => `${'a'.repeat(n - '@b.de'.length)}@b.de`;
    expect(make(254)).toHaveLength(254);
    expect(validateRequest({ ...ok, contact: make(254) }).contact).toBeUndefined();
    expect(validateRequest({ ...ok, contact: make(255) }).contact).toBeTruthy();
  });

  it('contact: rejects control characters', () => {
    expect(validateRequest({ ...ok, contact: 'a\u0007@b.de' }).contact).toBeTruthy();
  });

  it('note: boundary 500/501 in code points', () => {
    expect(validateRequest({ ...ok, note: 'a'.repeat(500) }).note).toBeUndefined();
    expect(validateRequest({ ...ok, note: 'a'.repeat(501) }).note).toBeTruthy();
    expect(validateRequest({ ...ok, note: '😀'.repeat(500) }).note).toBeUndefined();
    expect(validateRequest({ ...ok, note: '😀'.repeat(501) }).note).toBeTruthy();
  });

  it('note: newline allowed, other control characters rejected', () => {
    expect(validateRequest({ ...ok, note: 'a\nb' }).note).toBeUndefined();
    expect(validateRequest({ ...ok, note: 'a\tb' }).note).toBeTruthy();
    expect(validateRequest({ ...ok, note: 'a\u0000b' }).note).toBeTruthy();
  });

  it('reports several fields at once', () => {
    const e = validateRequest({ displayName: '', contact: 'x', note: '' });
    expect(Object.keys(e).sort()).toEqual(['contact', 'displayName']);
  });
});
