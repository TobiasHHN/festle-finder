import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { OrganizerStatusView } from '../OrganizerStatus';
import type { OrganizerStatusState } from '../useOrganizerStatus';

const mockSignOut = jest.fn();
jest.mock('expo-router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactElement }) => require('react').cloneElement(children, { href }),
}));
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ signOut: (...a: unknown[]) => mockSignOut(...a) }) }));
jest.mock('../../../ui/SessionExpired', () => {
  const { Text } = require('react-native');
  return { SessionExpired: ({ pool }: { pool: string }) => <Text>{`session-expired:${pool}`}</Text> };
});

const onRetry = jest.fn();
async function show(state: OrganizerStatusState) {
  await render(<OrganizerStatusView state={state} onRetry={onRetry} />);
}

beforeEach(() => jest.clearAllMocks());

describe('OrganizerStatusView (AC-8, AC-10)', () => {
  it('loading', async () => {
    await show({ kind: 'loading' });
    expect(screen.getByText('Lädt …')).toBeTruthy();
  });

  it('none: button navigates to /organizer/request', async () => {
    await show({ kind: 'none' });
    expect(screen.getByLabelText('Veranstalter werden').props.href).toBe('/organizer/request');
    expect(screen.getByRole('heading', { name: 'Veranstalter werden' })).toBeTruthy();
  });

  it('pending shows date', async () => {
    await show({ kind: 'pending', createdAt: '2026-11-01T10:00:00Z' });
    expect(screen.getByRole('heading', { name: 'Anfrage in Prüfung' })).toBeTruthy();
    expect(screen.getByText('Deine Anfrage wird geprüft (seit 01.11.2026)')).toBeTruthy();
  });

  it('rejected: re-request button', async () => {
    await show({ kind: 'rejected' });
    expect(screen.getByText('Deine Anfrage wurde abgelehnt')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Anfrage abgelehnt' })).toBeTruthy();
    expect(screen.getByLabelText('Erneut anfragen').props.href).toBe('/organizer/request');
  });

  it('creator just approved', async () => {
    await show({ kind: 'creator', justApproved: true });
    expect(screen.getByText('Du bist jetzt Veranstalter')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Du bist Veranstalter' })).toBeTruthy();
    expect(screen.getByLabelText('Meine Veranstaltungen').props.href).toBe('/organizer/events');
  });

  it('creator without flag: only the link', async () => {
    await show({ kind: 'creator', justApproved: false });
    expect(screen.queryByText('Du bist jetzt Veranstalter')).toBeNull();
    expect(screen.getByLabelText('Meine Veranstaltungen')).toBeTruthy();
  });

  it('needsRelogin', async () => {
    await show({ kind: 'needsRelogin' });
    expect(screen.getByText('Bitte melde dich ab und wieder an')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Abmelden'));
    expect(mockSignOut).toHaveBeenCalledWith('user');
  });

  it('error unauthorized -> SessionExpired user', async () => {
    await show({ kind: 'error', unauthorized: true });
    expect(screen.getByText('session-expired:user')).toBeTruthy();
  });

  it('other error -> retry', async () => {
    await show({ kind: 'error', unauthorized: false });
    await fireEvent.press(screen.getByLabelText('Erneut versuchen'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
