const dateFmt = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' });
const dateTimeFmt = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

function fmt(f: Intl.DateTimeFormat, iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : f.format(d);
}

/** e.g. "27.11.2026" (de-DE, medium). Returns the input when it is not a valid date. */
export function formatDate(iso: string): string {
  return fmt(dateFmt, iso);
}

/** e.g. "27.11.2026, 20:00". Returns the input when it is not a valid date. */
export function formatDateTime(iso: string): string {
  return fmt(dateTimeFmt, iso);
}
