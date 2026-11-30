import type { OrganizerEvent } from '../../api/types';
import { formatDate } from '../../ui/format';

export type StatusKind = 'published' | 'past' | 'deleted';

export function statusLabel(event: OrganizerEvent, now: Date): { kind: StatusKind; text: string } {
  if (event.status === 'deleted') {
    const date = event.deletedAt ? formatDate(event.deletedAt) : '';
    return { kind: 'deleted', text: date ? `Von einem Admin entfernt am ${date}` : 'Von einem Admin entfernt' };
  }
  if (new Date(event.startsAt).getTime() < now.getTime()) return { kind: 'past', text: 'Vergangen' };
  return { kind: 'published', text: 'Veröffentlicht' };
}
