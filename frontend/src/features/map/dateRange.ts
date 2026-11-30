export type DatePreset = 'today' | 'weekend' | 'upcoming';

const dayStart = (d: Date, offsetDays = 0) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays, 0, 0, 0, 0);
const dayEnd = (d: Date, offsetDays = 0) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays, 23, 59, 59, 0);

export function startOfTodayIso(now: Date): string {
  return dayStart(now).toISOString();
}

export function presetRange(preset: DatePreset, now: Date): { from: string; to?: string } {
  switch (preset) {
    case 'today':
      return { from: dayStart(now).toISOString(), to: dayEnd(now).toISOString() };
    case 'upcoming':
      return { from: dayStart(now).toISOString() };
    case 'weekend': {
      const dow = now.getDay(); // 0 = Sunday, 6 = Saturday
      if (dow === 6) return { from: dayStart(now).toISOString(), to: dayEnd(now, 1).toISOString() };
      if (dow === 0) return { from: dayStart(now).toISOString(), to: dayEnd(now).toISOString() };
      const toSat = 6 - dow;
      return { from: dayStart(now, toSat).toISOString(), to: dayEnd(now, toSat + 1).toISOString() };
    }
  }
}

export function formatLocalDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDistance(km: number): string {
  return (
    new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(km) +
    ' km'
  );
}

/** Parses 'YYYY-MM-DD' to the UTC ISO of the local start (or end) of that day; null if invalid. */
export function parseDateInput(value: string, endOfDay = false): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = endOfDay ? new Date(y, mo - 1, d, 23, 59, 59, 0) : new Date(y, mo - 1, d, 0, 0, 0, 0);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date.toISOString();
}
