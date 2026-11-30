import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { PublicEvent } from '../../../api/types';
import { EventList, type EventListProps } from '../EventList';

jest.mock('expo-router', () => {
  const { View } = require('react-native');
  return {
    Link: ({ href, children }: { href: string; children: ReactNode }) => (
      <View testID="link" accessibilityHint={href}>
        {children}
      </View>
    ),
  };
});

const event = (over: Partial<PublicEvent> = {}): PublicEvent => ({
  id: 'abc123',
  title: 'Hafenclub Night',
  type: 'club',
  startsAt: '2027-03-12T21:00:00Z',
  address: { street: 'Hafenstraße 12', zip: '78462', city: 'Konstanz', country: 'DE' },
  location: { lat: 47.66, lng: 9.17 },
  prices: [],
  menu: [],
  imageKeys: [],
  distanceKm: 12.34,
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  ...over,
});

function props(over: Partial<EventListProps> = {}): EventListProps {
  return {
    items: [event()],
    status: 'ready',
    hasMore: false,
    onLoadMore: jest.fn(),
    onRetry: jest.fn(),
    ...over,
  };
}

describe('EventList', () => {
  it('renders row content and links to /events/<id>', async () => {
    await render(<EventList {...props()} />);
    expect(screen.getByText('Club')).toBeOnTheScreen();
    expect(screen.getByText('Hafenclub Night')).toBeOnTheScreen();
    expect(screen.getByText('Konstanz')).toBeOnTheScreen();
    expect(screen.getByText('12,3 km')).toBeOnTheScreen();
    expect(screen.getByTestId('link').props.accessibilityHint).toBe('/events/abc123');
  });

  it('shows "Mehr laden" only with hasMore and calls onLoadMore', async () => {
    const p = props({ hasMore: true });
    const { rerender } = await render(<EventList {...p} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Mehr laden' }));
    expect(p.onLoadMore).toHaveBeenCalledTimes(1);
    await rerender(<EventList {...p} hasMore={false} />);
    expect(screen.queryByText('Mehr laden')).toBeNull();
  });

  it('disables the button while loading more', async () => {
    const p = props({ hasMore: true, status: 'loadingMore' });
    await render(<EventList {...p} />);
    await fireEvent.press(screen.getByText('Wird geladen…'));
    expect(p.onLoadMore).not.toHaveBeenCalled();
  });

  it('shows the loading state', async () => {
    await render(<EventList {...props({ items: [], status: 'loading' })} />);
    expect(screen.getByText('Veranstaltungen werden geladen…')).toBeOnTheScreen();
  });

  it('shows the empty state', async () => {
    await render(<EventList {...props({ items: [] })} />);
    expect(screen.getByText('Keine Veranstaltungen gefunden')).toBeOnTheScreen();
    expect(screen.getByText('Vergrößere den Umkreis oder ändere die Filter.')).toBeOnTheScreen();
  });

  it('shows the error state and retry calls onRetry', async () => {
    const p = props({ items: [], status: 'error' });
    await render(<EventList {...p} />);
    expect(
      screen.getByText(/Die Veranstaltungen konnten nicht geladen werden\. Prüfe deine Verbindung/),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(p.onRetry).toHaveBeenCalledTimes(1);
  });
});
