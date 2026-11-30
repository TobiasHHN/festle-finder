import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ApiError } from '../../../api/errors';
import type { OrganizerEvent } from '../../../api/types';
import { MyEventsScreen } from '../MyEventsScreen';

jest.mock('expo-router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactElement }) => require('react').cloneElement(children, { href }),
}));
jest.mock('../../../ui/SessionExpired', () => {
  const { Text } = require('react-native');
  return { SessionExpired: ({ pool }: { pool: string }) => <Text>{`session-expired:${pool}`}</Text> };
});
const mockList = jest.fn();
const mockDelete = jest.fn();
jest.mock('../../../api/client', () => ({
  listMyEvents: (...a: unknown[]) => mockList(...a),
  deleteEvent: (...a: unknown[]) => mockDelete(...a),
}));

function ev(id: string, over: Partial<OrganizerEvent> = {}): OrganizerEvent {
  return {
    id,
    title: `Titel ${id}`,
    type: 'party',
    startsAt: '2099-01-01T20:00:00Z',
    address: { street: 's', zip: '1', city: `Stadt ${id}`, country: 'DE' },
    location: { lat: 0, lng: 0 },
    prices: [],
    menu: [],
    imageKeys: [],
    createdAt: '',
    updatedAt: '',
    organizerId: 'o',
    status: 'published',
    ...over,
  } as OrganizerEvent;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockList.mockResolvedValue({
    items: [
      ev('a'),
      ev('b', { startsAt: '2020-01-01T20:00:00Z' }),
      ev('c', { status: 'deleted', deletedAt: '2026-11-20T10:00:00Z' }),
    ],
    nextCursor: null,
  });
});

describe('MyEventsScreen (AC-12..AC-14, AC-29)', () => {
  it('lists in API order with labels and city; actions only on published', async () => {
    await render(<MyEventsScreen />);
    await screen.findByText('Titel a');
    expect(mockList).toHaveBeenCalledWith({ limit: 20 });
    const titles = screen.getAllByText(/^Titel /).map((n) => n.props.children);
    expect(titles).toEqual(['Titel a', 'Titel b', 'Titel c']);
    expect(screen.getByText('Veröffentlicht')).toBeTruthy();
    expect(screen.getByText('Vergangen')).toBeTruthy();
    expect(screen.getByText('Von einem Admin entfernt am 20.11.2026')).toBeTruthy();
    expect(screen.getByText(/Stadt a/)).toBeTruthy();
    expect(screen.getAllByLabelText(/^Ansehen:/)).toHaveLength(2);
    expect(screen.queryByLabelText('Ansehen: Titel c')).toBeNull();
    expect(screen.queryByLabelText('Löschen: Titel c')).toBeNull();
  });

  it('link targets', async () => {
    await render(<MyEventsScreen />);
    await screen.findByText('Titel a');
    expect(screen.getByLabelText('Ansehen: Titel a').props.href).toBe('/events/a');
    expect(screen.getByLabelText('Bearbeiten: Titel a').props.href).toBe('/organizer/events/a/edit');
    expect(screen.getByLabelText('Neue Veranstaltung').props.href).toBe('/organizer/events/new');
    expect(screen.getByText('← Zum Konto')).toBeTruthy();
    expect(screen.getByRole('link', { name: '← Zum Konto' }).props.href).toBe('/account');
  });

  it('load more appends', async () => {
    mockList.mockResolvedValueOnce({ items: [ev('a')], nextCursor: 'c1' });
    mockList.mockResolvedValueOnce({ items: [ev('z')], nextCursor: null });
    await render(<MyEventsScreen />);
    await screen.findByText('Titel a');
    await fireEvent.press(screen.getByLabelText('Mehr laden'));
    await screen.findByText('Titel z');
    expect(mockList).toHaveBeenLastCalledWith({ limit: 20, cursor: 'c1' });
    expect(screen.getByText('Titel a')).toBeTruthy();
    expect(screen.queryByLabelText('Mehr laden')).toBeNull();
  });

  it('empty state', async () => {
    mockList.mockResolvedValue({ items: [], nextCursor: null });
    await render(<MyEventsScreen />);
    await screen.findByText('Noch keine Veranstaltungen');
    expect(screen.getByLabelText('Neue Veranstaltung')).toBeTruthy();
  });

  async function openDelete() {
    await render(<MyEventsScreen />);
    await screen.findByText('Titel a');
    await fireEvent.press(screen.getByLabelText('Löschen: Titel a'));
    await screen.findByText('Veranstaltung löschen?');
    expect(screen.getByText('Veranstaltung „Titel a“ wirklich löschen? Bilder werden ebenfalls gelöscht.')).toBeTruthy();
  }

  it('cancel sends nothing', async () => {
    await openDelete();
    await fireEvent.press(screen.getByLabelText('Abbrechen'));
    expect(mockDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Titel a')).toBeTruthy();
  });

  it('204 removes row with success notice', async () => {
    mockDelete.mockResolvedValue(undefined);
    await openDelete();
    await fireEvent.press(screen.getByLabelText('Löschen'));
    await screen.findByText('Veranstaltung gelöscht');
    expect(mockDelete).toHaveBeenCalledWith('a');
    expect(screen.queryByText('Titel a')).toBeNull();
  });

  it('404 removes row with notice', async () => {
    mockDelete.mockRejectedValue(new ApiError(404, 'EVENT_NOT_FOUND', 'x'));
    await openDelete();
    await fireEvent.press(screen.getByLabelText('Löschen'));
    await screen.findByText('Die Veranstaltung existiert nicht mehr');
    expect(screen.queryByText('Titel a')).toBeNull();
  });

  it('500 keeps row with error notice', async () => {
    mockDelete.mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    await openDelete();
    await fireEvent.press(screen.getByLabelText('Löschen'));
    await screen.findByText('Löschen fehlgeschlagen, bitte erneut versuchen');
    expect(screen.getByText('Titel a')).toBeTruthy();
  });

  it('401 on delete shows session expired', async () => {
    mockDelete.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    await openDelete();
    await fireEvent.press(screen.getByLabelText('Löschen'));
    await screen.findByText('session-expired:user');
  });

  it('401 on list shows session expired', async () => {
    mockList.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    await render(<MyEventsScreen />);
    await waitFor(() => expect(screen.getByText('session-expired:user')).toBeTruthy());
  });
});
