import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { EventDetails } from '../../../api/types';
import { ApiError } from '../../../api/errors';
import { resetConfigForTests } from '../../../config';
import { EventDetailsScreen } from '../EventDetailsScreen';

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

const mockGetEvent = jest.fn();
jest.mock('../../../api/client', () => ({
  getEvent: (id: string) => mockGetEvent(id),
}));

const event = (over: Partial<EventDetails> = {}): EventDetails => ({
  id: 'abc123',
  title: 'Hafenclub Night',
  description: 'Erste Zeile\nZweite Zeile',
  type: 'club',
  startsAt: '2027-03-12T21:00:00Z',
  endsAt: '2027-03-13T03:00:00Z',
  address: { street: 'Hafenstraße 12', zip: '78462', city: 'Konstanz', country: 'DE' },
  location: { lat: 47.66, lng: 9.17 },
  prices: [{ label: 'Abendkasse', amount: 1050, currency: 'EUR' }],
  menu: [{ name: 'Bier', price: { amount: 350, currency: 'EUR' } }, { name: 'Wasser' }],
  imageKeys: [],
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  ...over,
});

const OLD = process.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN;
const OLD_MOCKS = process.env.EXPO_PUBLIC_USE_MOCKS;
function setDomain(v: string | undefined) {
  if (v === undefined) delete process.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN;
  else process.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN = v;
  resetConfigForTests();
}

beforeEach(() => {
  mockGetEvent.mockReset();
  process.env.EXPO_PUBLIC_USE_MOCKS = 'true';
  setDomain(undefined);
});
afterAll(() => {
  if (OLD_MOCKS === undefined) delete process.env.EXPO_PUBLIC_USE_MOCKS;
  else process.env.EXPO_PUBLIC_USE_MOCKS = OLD_MOCKS;
  setDomain(OLD);
});

async function show(e: EventDetails = event(), onTitle?: (t: string) => void) {
  mockGetEvent.mockResolvedValue(e);
  await render(<EventDetailsScreen id={e.id} onTitle={onTitle} />);
  await screen.findByText(e.title);
}

describe('EventDetailsScreen', () => {
  it('AC-12 shows title, type, dates, address and description', async () => {
    await show();
    expect(screen.getByText('Hafenclub Night')).toBeOnTheScreen();
    expect(screen.getByText('Club')).toBeOnTheScreen();
    expect(screen.getByText(/ – /)).toBeOnTheScreen();
    expect(screen.getByText('Hafenstraße 12')).toBeOnTheScreen();
    expect(screen.getByText('78462 Konstanz')).toBeOnTheScreen();
    expect(screen.getByText('DE')).toBeOnTheScreen();
    expect(screen.getByText('Erste Zeile\nZweite Zeile')).toBeOnTheScreen();
  });

  it('AC-12 shows no end when endsAt is absent', async () => {
    await show(event({ endsAt: undefined }));
    expect(screen.getByText('Wann')).toBeOnTheScreen();
    expect(screen.queryByText(/ – /)).toBeNull();
  });

  it('AC-12 omits the description section when empty', async () => {
    await show(event({ description: undefined }));
    expect(screen.queryByText('Beschreibung')).toBeNull();
  });

  it('AC-13 shows prices and menu with and without price', async () => {
    await show();
    expect(screen.getByText('Preise')).toBeOnTheScreen();
    expect(screen.getByText('Abendkasse')).toBeOnTheScreen();
    expect(screen.getByText(/^10,50\s€$/)).toBeOnTheScreen();
    expect(screen.getByText('Speisekarte')).toBeOnTheScreen();
    expect(screen.getByText('Bier')).toBeOnTheScreen();
    expect(screen.getByText(/^3,50\s€$/)).toBeOnTheScreen();
    expect(screen.getByText('Wasser')).toBeOnTheScreen();
  });

  it('AC-13 hides both sections for empty lists', async () => {
    await show(event({ prices: [], menu: [] }));
    expect(screen.queryByText('Preise')).toBeNull();
    expect(screen.queryByText('Speisekarte')).toBeNull();
  });

  it('AC-14 renders images in order with labels', async () => {
    setDomain('d123.cloudfront.net');
    await show(event({ imageKeys: ['images/a.jpg', 'images/b.jpg', 'images/c.jpg'] }));
    const imgs = screen.getAllByLabelText(/^Bild \d+ von/);
    expect(imgs).toHaveLength(3);
    expect(imgs.map((i) => i.props.source.uri)).toEqual([
      'https://d123.cloudfront.net/images/a.jpg',
      'https://d123.cloudfront.net/images/b.jpg',
      'https://d123.cloudfront.net/images/c.jpg',
    ]);
    expect(imgs.map((i) => i.props.accessibilityLabel)).toEqual([
      'Bild 1 von 3 – Hafenclub Night',
      'Bild 2 von 3 – Hafenclub Night',
      'Bild 3 von 3 – Hafenclub Night',
    ]);
  });

  it('AC-14 shows no images without keys', async () => {
    setDomain('d123.cloudfront.net');
    await show(event({ imageKeys: [] }));
    expect(screen.queryAllByLabelText(/^Bild \d+ von/)).toHaveLength(0);
  });

  it('AC-14 shows no images without a domain', async () => {
    await show(event({ imageKeys: ['images/a.jpg'] }));
    expect(screen.queryAllByLabelText(/^Bild \d+ von/)).toHaveLength(0);
  });

  it('AC-16 shows loading text', async () => {
    mockGetEvent.mockReturnValue(new Promise(() => {}));
    await render(<EventDetailsScreen id="x" />);
    expect(screen.getByText('Lädt …')).toBeOnTheScreen();
  });

  it('AC-16 shows not-found state with link to /', async () => {
    mockGetEvent.mockRejectedValue(new ApiError(404, 'not_found', 'nope'));
    await render(<EventDetailsScreen id="x" />);
    expect(await screen.findByText('Veranstaltung nicht gefunden')).toBeOnTheScreen();
    expect(screen.getByTestId('link').props.accessibilityHint).toBe('/');
  });

  it('AC-16 shows error and retries', async () => {
    mockGetEvent.mockRejectedValueOnce(new ApiError(500, 'internal', 'boom'));
    mockGetEvent.mockResolvedValue(event());
    await render(<EventDetailsScreen id="abc123" />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.getByText('Hafenclub Night')).toBeOnTheScreen());
    expect(mockGetEvent).toHaveBeenCalledTimes(2);
  });

  it('AC-17 renders without any token provider and reports the title', async () => {
    const onTitle = jest.fn();
    await show(event(), onTitle);
    expect(onTitle).toHaveBeenCalledWith('Hafenclub Night');
  });

  it('AC-12 wraps long unbroken title and description', async () => {
    const long = 'x'.repeat(200);
    await show(event({ title: long, description: long + 'y' }));
    const flat = StyleSheet.flatten(screen.getByText(long).props.style);
    expect(flat).toMatchObject({ overflowWrap: 'anywhere', wordBreak: 'break-word' });
    const body = StyleSheet.flatten(screen.getByText(long + 'y').props.style);
    expect(body).toMatchObject({ overflowWrap: 'anywhere' });
  });
});
