const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;

/** Returns a German error message or null. Trims, counts code points (1-50), rejects control characters. */
export function validateName(value: string): string | null {
  const v = value.trim();
  const len = Array.from(v).length;
  if (len === 0) return 'Bitte gib einen Namen ein.';
  if (len > 50) return 'Maximal 50 Zeichen erlaubt.';
  if (CONTROL.test(v)) return 'Der Name enthält ungültige Zeichen.';
  return null;
}

export function validateProfile(input: { firstName: string; lastName: string }): { firstName?: string; lastName?: string } {
  const errors: { firstName?: string; lastName?: string } = {};
  const f = validateName(input.firstName);
  const l = validateName(input.lastName);
  if (f) errors.firstName = f;
  if (l) errors.lastName = l;
  return errors;
}
