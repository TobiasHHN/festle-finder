import { deInputToIso, isoToDeInput, isoToLocalInput, localInputToIso } from '../datetime';

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

describe('datetime', () => {
  it('formats ISO as local input', () => {
    const d = new Date(2026, 6, 18, 18, 5);
    expect(isoToLocalInput(iso(d))).toBe('2026-07-18T18:05');
    expect(isoToDeInput(iso(d))).toBe('18.07.2026 18:05');
  });

  it('converts local input to UTC ISO with seconds and Z', () => {
    const expected = iso(new Date(2026, 6, 18, 18, 0));
    expect(localInputToIso('2026-07-18T18:00')).toBe(expected);
    expect(expected).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/);
    expect(deInputToIso('18.07.2026 18:00')).toBe(expected);
    expect(deInputToIso('8.7.2026 9:30')).toBe(iso(new Date(2026, 6, 8, 9, 30)));
  });

  it('returns null / empty for invalid input', () => {
    expect(localInputToIso('')).toBeNull();
    expect(localInputToIso('2026-02-30T10:00')).toBeNull();
    expect(localInputToIso('2026-07-18T25:00')).toBeNull();
    expect(localInputToIso('nonsense')).toBeNull();
    expect(deInputToIso('31.02.2026 10:00')).toBeNull();
    expect(deInputToIso('2026-07-18 10:00')).toBeNull();
    expect(isoToLocalInput('nope')).toBe('');
    expect(isoToDeInput('nope')).toBe('');
  });

  it.each([
    [2026, 2, 29, 12, 0], // 2026-03-29 EU spring DST switch day
    [2026, 9, 25, 12, 0], // 2026-10-25 EU autumn DST switch day
    [2026, 2, 29, 4, 0],
    [2026, 9, 25, 1, 30],
    [2026, 2, 8, 12, 0], // US spring DST switch day
    [2026, 10, 1, 12, 0], // US autumn DST switch day
  ])('round-trips around DST (%i-%i-%i %i:%i)', (y, mo, d, h, mi) => {
    const date = new Date(y, mo, d, h, mi);
    const local = isoToLocalInput(iso(date));
    expect(localInputToIso(local)).toBe(iso(date));
    expect(deInputToIso(isoToDeInput(iso(date)))).toBe(iso(date));
  });
});
