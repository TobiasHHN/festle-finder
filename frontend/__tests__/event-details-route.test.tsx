import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import { ApiError } from '../src/api/errors';
import { getEventMock } from '../src/api/mocks/getEvent';
import eventsMock from '../src/api/mocks/events.json';

jest.mock('../src/api/client', () => ({
  ...jest.requireActual('../src/api/client'),
  getHealth: jest.fn(() => new Promise(() => {})),
  searchEvents: jest.fn(() => new Promise(() => {})),
  getEvent: jest.fn(),
}));
jest.mock('../src/features/map/Map', () => ({ __esModule: true, default: () => null }));

import { getEvent } from '../src/api/client';
import { resetConfigForTests } from '../src/config';

const first = eventsMock.items[0];

const OLD_MOCKS = process.env.EXPO_PUBLIC_USE_MOCKS;
afterAll(() => {
  if (OLD_MOCKS === undefined) delete process.env.EXPO_PUBLIC_USE_MOCKS;
  else process.env.EXPO_PUBLIC_USE_MOCKS = OLD_MOCKS;
  resetConfigForTests();
});

beforeEach(() => {
  process.env.EXPO_PUBLIC_USE_MOCKS = 'true';
  resetConfigForTests();
  (getEvent as jest.Mock).mockImplementation(async (id: string) => getEventMock(id));
});

describe('event details route', () => {
  it('AC-15: deep link /events/{id} renders the event', async () => {
    await renderRouter('./app', { initialUrl: `/events/${first.id}` });

    expect(await screen.findByText(first.title)).toBeTruthy();
    expect(screen).toHavePathname(`/events/${first.id}`);
    expect(getEvent).toHaveBeenCalledWith(first.id);
  });

  it('AC-15: back link points to / and navigates there', async () => {
    await renderRouter('./app', { initialUrl: `/events/${first.id}` });

    const back = await screen.findByLabelText('Zurück zur Übersicht');
    expect(back.props.href).toBe('/');
    await fireEvent.press(back);
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('AC-15: unknown id shows the not-found state', async () => {
    (getEvent as jest.Mock).mockRejectedValue(new ApiError(404, 'EVENT_NOT_FOUND', 'nf'));
    await renderRouter('./app', { initialUrl: '/events/01ARZ3NDEKTSV4RRFFQ69G5FAV' });

    expect(await screen.findByText('Veranstaltung nicht gefunden')).toBeTruthy();
  });

  it('AC-16: document.title (web) equals the event title once loaded', async () => {
    const { Platform } = require('react-native');
    const g = globalThis as unknown as { document?: { title: string } };
    const hadDocument = typeof g.document !== 'undefined';
    if (!hadDocument) g.document = { title: '' };
    const oldOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      await renderRouter('./app', { initialUrl: `/events/${first.id}` });
      await screen.findByText(first.title);
      await waitFor(() => expect(g.document!.title).toBe(first.title));
    } finally {
      Object.defineProperty(Platform, 'OS', { value: oldOS, configurable: true });
      if (!hadDocument) delete g.document;
    }
  });
});
