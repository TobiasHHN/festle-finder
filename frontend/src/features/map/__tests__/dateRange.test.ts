import { formatDistance, formatLocalDateTime, parseDateInput, presetRange, startOfTodayIso } from '../dateRange';

// Expectations are built with local Date constructors, so they hold in any TZ.
const iso = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) =>
  new Date(y, m - 1, d, h, mi, s, 0).toISOString();

describe('presetRange', () => {
  const wed = new Date(2026, 10, 25, 15, 30);
  const sat = new Date(2026, 10, 28, 12, 0);
  const sun = new Date(2026, 10, 29, 23, 0);

  it('today', () => {
    expect(presetRange('today', wed)).toEqual({ from: iso(2026, 11, 25), to: iso(2026, 11, 25, 23, 59, 59) });
  });
  it('upcoming has no to', () => {
    expect(presetRange('upcoming', wed)).toEqual({ from: iso(2026, 11, 25) });
  });
  it('weekend from Wednesday is the next weekend', () => {
    expect(presetRange('weekend', wed)).toEqual({ from: iso(2026, 11, 28), to: iso(2026, 11, 29, 23, 59, 59) });
  });
  it('weekend on Saturday starts today', () => {
    expect(presetRange('weekend', sat)).toEqual({ from: iso(2026, 11, 28), to: iso(2026, 11, 29, 23, 59, 59) });
  });
  it('weekend on Sunday is just today', () => {
    expect(presetRange('weekend', sun)).toEqual({ from: iso(2026, 11, 29), to: iso(2026, 11, 29, 23, 59, 59) });
  });
  it('weekend across the March DST change (local boundaries)', () => {
    const fri = new Date(2026, 2, 27, 10, 0);
    expect(presetRange('weekend', fri)).toEqual({ from: iso(2026, 3, 28), to: iso(2026, 3, 29, 23, 59, 59) });
  });
  it('weekend across the October DST change (local boundaries)', () => {
    const thu = new Date(2026, 9, 22, 10, 0);
    expect(presetRange('weekend', thu)).toEqual({ from: iso(2026, 10, 24), to: iso(2026, 10, 25, 23, 59, 59) });
  });
  it('startOfTodayIso', () => {
    expect(startOfTodayIso(wed)).toBe(iso(2026, 11, 25));
  });
});

describe('formatters', () => {
  it('formatDistance', () => {
    expect(formatDistance(12.34)).toBe('12,3 km');
    expect(formatDistance(5)).toBe('5,0 km');
  });
  it('formatLocalDateTime renders de-DE with weekday', () => {
    const out = formatLocalDateTime(iso(2026, 11, 28, 20, 0));
    expect(out).toContain('28.11.2026');
    expect(out).toContain('20:00');
  });
  it('formatLocalDateTime of invalid input is empty', () => {
    expect(formatLocalDateTime('nope')).toBe('');
  });
});

describe('parseDateInput', () => {
  it('parses start and end of day', () => {
    expect(parseDateInput('2026-11-28')).toBe(iso(2026, 11, 28));
    expect(parseDateInput('2026-11-28', true)).toBe(iso(2026, 11, 28, 23, 59, 59));
  });
  it.each(['', '28.11.2026', '2026-13-01', '2026-02-30', '2026-1-1', 'abc'])('rejects %p', (v) => {
    expect(parseDateInput(v)).toBeNull();
  });
});
