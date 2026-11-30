import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { resetConfigForTests } from '../../../config';
import { EventDetailsScreen } from '../EventDetailsScreen';

jest.mock('expo-router', () => ({ Link: ({ children }: { children: ReactNode }) => children }));
const mockGetEvent = jest.fn();
jest.mock('../../../api/client', () => ({ getEvent: (id: string) => mockGetEvent(id) }));

const ev = {
  id: 'e1',
  title: 'Hafenclub',
  type: 'club',
  startsAt: '2027-03-12T21:00:00Z',
  address: { street: 'S 1', zip: '78462', city: 'Konstanz', country: 'DE' },
  location: { lat: 47.6, lng: 9.1 },
  prices: [],
  menu: [],
  imageKeys: [],
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
};

beforeAll(() => {
  process.env.EXPO_PUBLIC_USE_MOCKS = 'true';
  resetConfigForTests();
});

describe('renderActions', () => {
  it('renders only in the ready state', async () => {
    let resolve!: (v: unknown) => void;
    mockGetEvent.mockReturnValue(new Promise((r) => (resolve = r)));
    await render(
      <EventDetailsScreen id="e1" renderActions={(e) => <Text>actions-{e.id}</Text>} />,
    );
    expect(screen.queryByText('actions-e1')).toBeNull();
    resolve(ev);
    expect(await screen.findByText('actions-e1')).toBeTruthy();
  });
});
