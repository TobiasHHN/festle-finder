import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ApiError } from '../src/api/errors';
import type { EventDetails } from '../src/api/types';
import EditEventRoute from '../app/organizer/events/[id]/edit';
import NewEventRoute from '../app/organizer/events/new';

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  return {
    router: { replace: (...a: unknown[]) => mockReplace(...a), push: (...a: unknown[]) => mockPush(...a) },
    useLocalSearchParams: () => mockParams,
    Link: ({ href, children }: { href: string; children: React.ReactElement }) => require('react').cloneElement(children, { href }),
  };
});
jest.mock('../src/features/organizer/CreatorGuard', () => ({
  CreatorGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../src/ui/SessionExpired', () => {
  const { Text } = require('react-native');
  return { SessionExpired: ({ pool }: { pool: string }) => <Text>{`session-expired:${pool}`}</Text> };
});
jest.mock('../src/features/organizer/DateTimeField', () => {
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: ({ label, value, onChange, testID }: any) => (
      <TextInput accessibilityLabel={label} testID={`dt-${testID}`} value={value} onChangeText={onChange} />
    ),
  };
});
jest.mock('../src/config', () => ({ getConfig: () => ({ imageBaseUrl: 'https://cdn.example.com' }) }));
const mockUpload = jest.fn();
jest.mock('../src/features/organizer/useImageUpload', () => {
  const { useState } = require('react');
  return {
    useImageUpload: () => {
      const [error, setError] = useState(null);
      return {
        upload: async (f: unknown) => {
          try {
            return await mockUpload(f);
          } catch (e) {
            setError('Upload fehlgeschlagen. Bitte erneut versuchen.');
            throw e;
          }
        },
        uploading: false,
        error,
        unauthorized: false,
        previews: {},
        forget: jest.fn(),
      };
    },
  };
});
jest.mock('../src/features/organizer/ImagePicker', () => {
  const { Pressable, Text } = require('react-native');
  return {
    ImagePicker: ({ onPick, disabled }: any) => (
      <Pressable accessibilityLabel="pick-image" disabled={disabled} onPress={() => onPick({ type: 'image/jpeg' })}>
        <Text>Bild wählen</Text>
      </Pressable>
    ),
  };
});
jest.mock('../src/features/organizer/LocationPicker', () => ({ __esModule: true, default: () => null }));

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockGet = jest.fn();
jest.mock('../src/api/client', () => ({
  createEvent: (...a: unknown[]) => mockCreate(...a),
  updateEvent: (...a: unknown[]) => mockUpdate(...a),
  getEvent: (...a: unknown[]) => mockGet(...a),
}));

const event: EventDetails = {
  id: 'e1',
  title: 'Sommerfest',
  description: 'Spaß',
  type: 'party',
  startsAt: '2099-07-01T18:00:00Z',
  address: { street: 'Hauptstr. 1', zip: '80331', city: 'München', country: 'DE' },
  location: { lat: 48.137, lng: 11.575 },
  prices: [{ label: 'Ticket', amount: 1250, currency: 'EUR' }],
  menu: [],
  imageKeys: ['img/a.jpg'],
  createdAt: '',
  updatedAt: '',
} as unknown as EventDetails;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

async function fillNew() {
  await fireEvent.changeText(screen.getByTestId('title'), 'Neues Fest');
  await fireEvent.press(screen.getByLabelText('Club'));
  await fireEvent.changeText(screen.getByTestId('dt-startsAt'), '2099-08-01T20:00');
  await fireEvent.changeText(screen.getByTestId('street'), 'Weg 2');
  await fireEvent.changeText(screen.getByTestId('zip'), '10115');
  await fireEvent.changeText(screen.getByTestId('city'), 'Berlin');
  await fireEvent.changeText(screen.getByTestId('lat'), '52.5');
  await fireEvent.changeText(screen.getByTestId('lng'), '13.4');
}

describe('new event route (AC-15, AC-16)', () => {
  it('creates once and redirects to edit with created=1', async () => {
    mockCreate.mockResolvedValue({ ...event, id: 'new1' });
    await render(<NewEventRoute />);
    expect(screen.getByText('Neue Veranstaltung')).toBeTruthy();
    await fillNew();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(mockCreate).toHaveBeenCalledTimes(1);
    const body = mockCreate.mock.calls[0][0];
    expect(body).toMatchObject({
      title: 'Neues Fest',
      type: 'club',
      address: { street: 'Weg 2', zip: '10115', city: 'Berlin', country: 'DE' },
      location: { lat: 52.5, lng: 13.4 },
      prices: [],
      menu: [],
    });
    expect(mockReplace).toHaveBeenCalledWith('/organizer/events/new1/edit?created=1');
  });

  it('shows the server message on 400', async () => {
    mockCreate.mockRejectedValue(new ApiError(400, 'invalid', 'Titel ist ungültig'));
    await render(<NewEventRoute />);
    await fillNew();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(await screen.findByText('Titel ist ungültig')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('shows session expired on 401', async () => {
    mockCreate.mockRejectedValue(new ApiError(401, 'unauthorized', 'x'));
    await render(<NewEventRoute />);
    await fillNew();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(await screen.findByText('session-expired:user')).toBeTruthy();
  });

  it('shows a generic error otherwise', async () => {
    mockCreate.mockRejectedValue(new Error('boom'));
    await render(<NewEventRoute />);
    await fillNew();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(await screen.findByText(/konnte nicht gespeichert werden/)).toBeTruthy();
  });
});

describe('edit event route (AC-17..AC-20, AC-23)', () => {
  beforeEach(() => {
    mockParams = { id: 'e1' };
  });

  it('pre-fills from getEvent and saves with imageKeys', async () => {
    mockGet.mockResolvedValue(event);
    mockUpdate.mockResolvedValue(event);
    await render(<EditEventRoute />);
    expect(await screen.findByDisplayValue('Sommerfest')).toBeTruthy();
    expect(screen.getByText('Veranstaltung bearbeiten')).toBeTruthy();
    expect(screen.getByTestId('prices-0-amount').props.value).toBe('12,50');
    await fireEvent.changeText(screen.getByTestId('title'), 'Sommerfest 2');
    await fireEvent.press(screen.getByText('Änderungen speichern'));
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate.mock.calls[0][0]).toBe('e1');
    expect(mockUpdate.mock.calls[0][1]).toMatchObject({ title: 'Sommerfest 2', imageKeys: ['img/a.jpg'] });
    expect(await screen.findByText('Gespeichert')).toBeTruthy();
    // baseline reset: Zurück no longer asks for confirmation
    await fireEvent.press(screen.getByText('Zurück'));
    expect(mockPush).toHaveBeenCalledWith('/organizer/events');
  });

  it('shows the created notice', async () => {
    mockParams = { id: 'e1', created: '1' };
    mockGet.mockResolvedValue(event);
    await render(<EditEventRoute />);
    expect(await screen.findByText('Gespeichert. Du kannst jetzt Bilder hinzufügen.')).toBeTruthy();
  });

  it('shows not found when loading returns 404', async () => {
    mockGet.mockRejectedValue(new ApiError(404, 'not_found', 'x'));
    await render(<EditEventRoute />);
    expect(await screen.findByText('Veranstaltung nicht gefunden')).toBeTruthy();
    expect(screen.getByText('Zu meinen Veranstaltungen')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zu meinen Veranstaltungen' }).props.href).toBe('/organizer/events');
  });

  it('shows session expired when loading returns 401', async () => {
    mockGet.mockRejectedValue(new ApiError(401, 'unauthorized', 'x'));
    await render(<EditEventRoute />);
    expect(await screen.findByText('session-expired:user')).toBeTruthy();
  });

  it.each([
    [404, 'Veranstaltung nicht gefunden'],
    [403, 'Das ist nicht deine Veranstaltung'],
    [400, 'Ungültige Eingabe'],
  ])('save error %s', async (status, text) => {
    mockGet.mockResolvedValue(event);
    mockUpdate.mockRejectedValue(new ApiError(status, 'e', 'Ungültige Eingabe'));
    await render(<EditEventRoute />);
    await screen.findByDisplayValue('Sommerfest');
    await fireEvent.press(screen.getByText('Änderungen speichern'));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('save 401 shows session expired', async () => {
    mockGet.mockResolvedValue(event);
    mockUpdate.mockRejectedValue(new ApiError(401, 'unauthorized', 'x'));
    await render(<EditEventRoute />);
    await screen.findByDisplayValue('Sommerfest');
    await fireEvent.press(screen.getByText('Änderungen speichern'));
    expect(await screen.findByText('session-expired:user')).toBeTruthy();
  });

  describe('images (AC-20..AC-23)', () => {
    it('appends an uploaded key and sends it in the PUT', async () => {
      mockGet.mockResolvedValue(event);
      mockUpdate.mockResolvedValue(event);
      mockUpload.mockResolvedValue('img/b.jpg');
      await render(<EditEventRoute />);
      await screen.findByDisplayValue('Sommerfest');
      expect(screen.getByText('Bilder')).toBeTruthy();
      await fireEvent.press(screen.getByLabelText('pick-image'));
      expect(await screen.findByLabelText('Bild 2 entfernen')).toBeTruthy();
      await fireEvent.press(screen.getByText('Änderungen speichern'));
      expect(mockUpdate.mock.calls[0][1].imageKeys).toEqual(['img/a.jpg', 'img/b.jpg']);
    });

    it('reorders and removes images in the PUT', async () => {
      mockGet.mockResolvedValue({ ...event, imageKeys: ['img/a.jpg', 'img/b.jpg', 'img/c.jpg'] });
      mockUpdate.mockResolvedValue(event);
      await render(<EditEventRoute />);
      await screen.findByDisplayValue('Sommerfest');
      await fireEvent.press(screen.getByLabelText('Bild 2 nach vorne'));
      await fireEvent.press(screen.getByLabelText('Bild 3 entfernen'));
      await fireEvent.press(screen.getByText('Änderungen speichern'));
      expect(mockUpdate.mock.calls[0][1].imageKeys).toEqual(['img/b.jpg', 'img/a.jpg']);
    });

    it('shows the error and keeps the list when upload fails', async () => {
      mockGet.mockResolvedValue(event);
      mockUpload.mockRejectedValue(new Error('x'));
      await render(<EditEventRoute />);
      await screen.findByDisplayValue('Sommerfest');
      await fireEvent.press(screen.getByLabelText('pick-image'));
      expect(await screen.findByText('Upload fehlgeschlagen. Bitte erneut versuchen.')).toBeTruthy();
      expect(screen.queryByLabelText('Bild 2 entfernen')).toBeNull();
    });

    it('asks for confirmation on Zurück after an image change', async () => {
      mockGet.mockResolvedValue(event);
      await render(<EditEventRoute />);
      await screen.findByDisplayValue('Sommerfest');
      await fireEvent.press(screen.getByLabelText('Bild 1 entfernen'));
      await fireEvent.press(screen.getByText('Zurück'));
      expect(await screen.findByText('Ungespeicherte Änderungen verwerfen?')).toBeTruthy();
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('create route has no images section', async () => {
      await render(<NewEventRoute />);
      expect(screen.queryByText('Bilder')).toBeNull();
      expect(screen.queryByLabelText('pick-image')).toBeNull();
    });
  });
});
