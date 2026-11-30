// Local union; may later be replaced by the import from src/api/types.
export type EventType = 'party' | 'festival' | 'concert' | 'street_fest' | 'club' | 'other';

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  party: 'Party',
  festival: 'Festival',
  concert: 'Konzert',
  street_fest: 'Straßenfest',
  club: 'Club',
  other: 'Sonstiges',
};

export const EVENT_TYPES: readonly EventType[] = [
  'party',
  'festival',
  'concert',
  'street_fest',
  'club',
  'other',
];

export function eventTypeLabel(type: string): string {
  return (EVENT_TYPE_LABELS as Record<string, string>)[type] ?? EVENT_TYPE_LABELS.other;
}
