import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { PublicEvent } from '../../../api/types';
import { searchEvents } from '../../../api/client';
import { FALLBACK_CENTER } from '../constants';
import { SearchScreen } from '../SearchScreen';

jest.mock('../../../api/client', () => ({ searchEvents: jest.fn() }));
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
jest.mock('../Map', () => {
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: (p: { onSearchHere: (c: { lat: number; lng: number }) => void }) => (
      <Pressable accessibilityRole="button" onPress={() => p.onSearchHere({ lat: 47.8, lng: 9.6 })}>
        <Text>Hier suchen (Mock)</Text>
      </Pressable>
    ),
  };
});

let mockWidth = 1024;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 800, scale: 1, fontScale: 1 }),
}));

const search = searchEvents as jest.Mock;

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
  distanceKm: 1.2,
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  ...over,
});

function setGeo(kind: 'deny' | 'grant') {
  Object.defineProperty(global.navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: (p: unknown) => void, fail: () => void) =>
        kind === 'deny' ? fail() : ok({ coords: { latitude: 48.1, longitude: 11.5 } }),
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockWidth = 1024;
  setGeo('deny');
  search.mockResolvedValue({ items: [event()] });
});

describe('SearchScreen', () => {
  it('AC-17: fallback hint and first search with fallback center, 25 km, from start of today', async () => {
    await render(<SearchScreen />);
    expect(await screen.findByText('Standort nicht verfügbar – es wird Konstanz angezeigt.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Veranstaltungen in deiner Nähe' })).toBeTruthy();
    const params = search.mock.calls[0][0];
    expect(params.lat).toBe(FALLBACK_CENTER.lat);
    expect(params.lng).toBe(FALLBACK_CENTER.lng);
    expect(params.radiusKm).toBe(25);
    const d = new Date();
    expect(params.from).toBe(new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString());
    expect(await screen.findByText(/^1.Veranstaltung im Umkreis von 25.km$/)).toBeTruthy();
  });

  it('AC-17: granted geolocation uses the position and shows no hint', async () => {
    setGeo('grant');
    await render(<SearchScreen />);
    await screen.findByText(/im Umkreis von/);
    expect(search.mock.calls[0][0].lat).toBe(48.1);
    expect(screen.queryByText(/Standort nicht verfügbar/)).toBeNull();
  });

  it('AC-19: "Hier suchen" re-runs the search with the new center and the same filters', async () => {
    await render(<SearchScreen />);
    await screen.findByText(/im Umkreis von/);
    await fireEvent.press(screen.getByText('Hier suchen (Mock)'));
    const last = search.mock.calls[search.mock.calls.length - 1][0];
    expect(last.lat).toBe(47.8);
    expect(last.lng).toBe(9.6);
    expect(last.radiusKm).toBe(25);
    expect(last.from).toBe(search.mock.calls[0][0].from);
  });

  it('AC-21: pressing a radius chip runs a new first-page search', async () => {
    await render(<SearchScreen />);
    await screen.findByText(/im Umkreis von/);
    await fireEvent.press(screen.getByLabelText('50 km'));
    const last = search.mock.calls[search.mock.calls.length - 1][0];
    expect(last.radiusKm).toBe(50);
    expect(last.cursor).toBeUndefined();
  });

  it('AC-22: at 375 px a toggle switches between map and list', async () => {
    mockWidth = 375;
    await render(<SearchScreen />);
    await screen.findByText(/im Umkreis von/);
    expect(screen.getByRole('tab', { name: 'Karte' })).toBeTruthy();
    expect(screen.getByText('Hier suchen (Mock)')).toBeTruthy();
    expect(screen.queryByLabelText(/Hafenclub Night/)).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Liste' }));
    expect(screen.queryByText('Hier suchen (Mock)')).toBeNull();
    expect(screen.getByLabelText(/Hafenclub Night/)).toBeTruthy();
  });

  it('keeps the custom range input when filters are collapsed and re-opened', async () => {
    mockWidth = 375;
    await render(<SearchScreen />);
    await screen.findByText(/im Umkreis von/);
    await fireEvent.press(screen.getByRole('button', { name: 'Filter' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Zeitraum…' }));
    await fireEvent.changeText(screen.getByLabelText('Von'), '2027-03-01');
    await fireEvent.press(screen.getByRole('button', { name: 'Filter ausblenden' }));
    expect(screen.queryByLabelText('Von')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByLabelText('Von').props.value).toBe('2027-03-01');
  });

  it('AC-22: at 1024 px there is no toggle and map and list are both shown', async () => {
    await render(<SearchScreen />);
    await screen.findByText(/im Umkreis von/);
    expect(screen.queryByRole('tab', { name: 'Karte' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Liste' })).toBeNull();
    expect(screen.getByText('Hier suchen (Mock)')).toBeTruthy();
    expect(screen.getByLabelText(/Hafenclub Night/)).toBeTruthy();
  });

  it('AC-23: list rows link to /events/<id>', async () => {
    await render(<SearchScreen />);
    await screen.findByLabelText(/Hafenclub Night/);
    expect(screen.getByTestId('link').props.accessibilityHint).toBe('/events/abc123');
  });

  it('AC-24: loading state while the search is pending', async () => {
    search.mockReturnValueOnce(new Promise(() => {}));
    await render(<SearchScreen />);
    expect(await screen.findByText('Veranstaltungen werden geladen…')).toBeTruthy();
  });

  it('AC-24: empty result shows the empty message', async () => {
    search.mockResolvedValueOnce({ items: [] });
    await render(<SearchScreen />);
    expect(await screen.findByText('Keine Veranstaltungen gefunden')).toBeTruthy();
  });

  it('AC-24: error shows a retry button that searches again', async () => {
    search.mockRejectedValueOnce(new Error('boom'));
    await render(<SearchScreen />);
    const retry = await screen.findByText('Erneut versuchen');
    const calls = search.mock.calls.length;
    await act(async () => {
      fireEvent.press(retry);
    });
    expect(search.mock.calls.length).toBe(calls + 1);
    expect(await screen.findByText(/im Umkreis von/)).toBeTruthy();
  });
});
