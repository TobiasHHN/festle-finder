import { validateName, validateProfile } from '../validate';

describe('validateName (AC-6)', () => {
  it('accepts and trims', () => expect(validateName('  Anna  ')).toBeNull());
  it('rejects empty and whitespace', () => {
    expect(validateName('')).not.toBeNull();
    expect(validateName('   ')).not.toBeNull();
  });
  it('50 ok, 51 too long', () => {
    expect(validateName('a'.repeat(50))).toBeNull();
    expect(validateName('a'.repeat(51))).not.toBeNull();
  });
  it('counts emoji as one rune', () => {
    expect(validateName('😀'.repeat(50))).toBeNull();
    expect(validateName('😀'.repeat(51))).not.toBeNull();
  });
  it('rejects control characters', () => {
    expect(validateName('An\u0000na')).not.toBeNull();
    expect(validateName('An\nna')).not.toBeNull();
  });
  it('validateProfile reports per field', () => {
    expect(validateProfile({ firstName: 'A', lastName: '' })).toEqual({ lastName: expect.any(String) });
    expect(validateProfile({ firstName: 'A', lastName: 'B' })).toEqual({});
  });
});
