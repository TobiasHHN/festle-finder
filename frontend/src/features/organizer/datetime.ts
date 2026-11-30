const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** ISO string -> "YYYY-MM-DDTHH:mm" in local time. Returns '' for an invalid ISO string. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localParts(y: number, mo: number, d: number, h: number, mi: number): string | null {
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== y ||
    date.getMonth() !== mo - 1 ||
    date.getDate() !== d ||
    date.getHours() !== h ||
    date.getMinutes() !== mi
  ) {
    return null; // invalid calendar date or non-existent local time (DST gap)
  }
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** "YYYY-MM-DDTHH:mm" (local) -> UTC ISO "2026-07-18T16:00:00Z", or null when invalid. */
export function localInputToIso(value: string): string | null {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/);
  if (!m) return null;
  return localParts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

/** ISO string -> "TT.MM.JJJJ HH:MM" in local time. Returns '' for an invalid ISO string. */
export function isoToDeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${pad(d.getFullYear(), 4)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "TT.MM.JJJJ HH:MM" (local) -> UTC ISO, or null when invalid. */
export function deInputToIso(value: string): string | null {
  const m = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return localParts(Number(m[3]), Number(m[2]), Number(m[1]), Number(m[4]), Number(m[5]));
}
