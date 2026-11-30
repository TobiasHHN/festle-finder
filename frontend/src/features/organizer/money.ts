export const MAX_CENTS = 10_000_000;

/**
 * Parses a euro input into integer cents. Accepts "10", "10,5", "10,50", "10.50",
 * "1.234,50" (de thousands separator) and an optional "€". Returns null when invalid
 * or outside 0…100.000,00 €.
 */
export function parseEuro(input: string): number | null {
  const s = input.replace(/€/g, '').trim();
  if (s === '') return null;
  let whole: string;
  let frac = '';
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/))) {
    whole = m[1].replace(/\./g, '');
    frac = m[2] ?? '';
  } else if ((m = s.match(/^(\d+)(?:[,.](\d{1,2}))?$/))) {
    whole = m[1];
    frac = m[2] ?? '';
  } else {
    return null;
  }
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_CENTS) return null;
  return cents;
}

/** Cents → "10,50" (de-DE decimals, no thousands separator, no currency sign). */
export function formatEuroInput(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = String(cents % 100).padStart(2, '0');
  return `${whole},${frac}`;
}
