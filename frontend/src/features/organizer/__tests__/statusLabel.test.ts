import type { OrganizerEvent } from '../../../api/types';
import { statusLabel } from '../statusLabel';

const base = { startsAt: '2026-12-01T20:00:00Z', status: 'published' } as OrganizerEvent;
const now = new Date('2026-11-27T12:00:00Z');

describe('statusLabel (AC-12)', () => {
  it('published future', () => {
    expect(statusLabel(base, now)).toEqual({ kind: 'published', text: 'Veröffentlicht' });
  });
  it('published past', () => {
    expect(statusLabel({ ...base, startsAt: '2026-11-01T20:00:00Z' }, now)).toEqual({ kind: 'past', text: 'Vergangen' });
  });
  it('deleted with de-DE date', () => {
    const r = statusLabel({ ...base, status: 'deleted', deletedAt: '2026-11-20T10:00:00Z' }, now);
    expect(r).toEqual({ kind: 'deleted', text: 'Von einem Admin entfernt am 20.11.2026' });
  });
  it('deleted past event stays deleted', () => {
    const r = statusLabel({ ...base, startsAt: '2026-01-01T00:00:00Z', status: 'deleted', deletedAt: '2026-11-20T10:00:00Z' }, now);
    expect(r.kind).toBe('deleted');
  });
});
