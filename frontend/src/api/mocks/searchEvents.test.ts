import { searchEventsMock } from './searchEvents';

const NOW = new Date('2026-11-27T12:00:00Z');
const base = { lat: '47.6603', lng: '9.1758' };
const search = (q: Record<string, string | undefined> = {}) =>
  searchEventsMock({ ...base, ...q }, NOW);
const titles = (q?: Record<string, string | undefined>) => search(q).items.map((e) => e.title);

describe('searchEventsMock', () => {
  it('default radius 25 km hides the far event; radiusKm=50 shows it', () => {
    expect(titles()).not.toContain('Rutenfest Ravensburg');
    expect(titles({ radiusKm: '50' })).toContain('Rutenfest Ravensburg');
  });

  it('hides past events by default and shows them with an explicit from', () => {
    expect(titles()).not.toContain('Herbstparty im Seerhein-Keller');
    expect(titles({ from: '2026-01-01T00:00:00Z' })).toContain('Herbstparty im Seerhein-Keller');
  });

  it('filters by from/to inclusively', () => {
    const r = titles({ from: '2027-03-12T21:00:00Z', to: '2027-05-01T20:00:00Z' });
    expect(r).toEqual(['Hafenclub Night', 'Hausparty auf der Insel']);
  });

  it('filters by comma-separated types', () => {
    const r = search({ type: 'party,club' }).items;
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((e) => e.type === 'party' || e.type === 'club')).toBe(true);
    expect(titles({ type: 'club' })).toEqual(['Hafenclub Night']);
  });

  it('city filter is trimmed, case-insensitive equality, not substring', () => {
    expect(titles({ city: '  konstanz ' })).toEqual([
      'Hafenclub Night',
      'Jazz am Münsterplatz',
      'Seenachtfest Konstanz',
    ]);
    expect(titles({ city: 'konst' })).toEqual([]);
  });

  it('sorts by startsAt ascending', () => {
    const starts = search({ radiusKm: '50' }).items.map((e) => e.startsAt);
    expect(starts).toEqual([...starts].sort());
  });

  it('returns the public shape with distanceKm and no organizerId/status', () => {
    const e = search().items[0] as unknown as Record<string, unknown>;
    expect(e).not.toHaveProperty('organizerId');
    expect(e).not.toHaveProperty('status');
    expect(typeof e.distanceKm).toBe('number');
    expect(Math.round((e.distanceKm as number) * 10)).toBeCloseTo((e.distanceKm as number) * 10);
  });

  it('pages through all results exactly once; last nextCursor is null', () => {
    const all = search({ radiusKm: '50' }).items.map((e) => e.id);
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const p = search({ radiusKm: '50', limit: '2', cursor });
      seen.push(...p.items.map((e) => e.id));
      pages++;
      if (p.nextCursor === null) break;
      cursor = p.nextCursor;
    }
    expect(seen).toEqual(all);
    expect(pages).toBeGreaterThan(1);
  });
});
