import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { CreatorGuard } from '../CreatorGuard';

const mockSignIn = jest.fn();
jest.mock('expo-router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactElement }) => require('react').cloneElement(children, { href }),
}));
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ signIn: (...a: unknown[]) => mockSignIn(...a) }) }));
jest.mock('../../../ui/SessionExpired', () => {
  const { Text: T } = require('react-native');
  return { SessionExpired: ({ pool }: { pool: string }) => <T>{`session-expired:${pool}`}</T> };
});
let mockRole: Record<string, unknown>;
jest.mock('../../auth/useRole', () => ({ useRole: () => mockRole }));

const childMount = jest.fn();
function Child() {
  childMount();
  return <Text>child-content</Text>;
}
async function show() {
  await render(
    <CreatorGuard>
      <Child />
    </CreatorGuard>,
  );
}
const reload = jest.fn();
beforeEach(() => jest.clearAllMocks());

describe('CreatorGuard (AC-11, AC-29)', () => {
  it('loading', async () => {
    mockRole = { status: 'loading', role: null, unauthorized: false, reload };
    await show();
    expect(screen.getByText('Lädt …')).toBeTruthy();
    expect(childMount).not.toHaveBeenCalled();
  });
  it('viewer shows message, no children, links to request and account', async () => {
    mockRole = { status: 'ready', role: 'viewer', unauthorized: false, reload };
    await show();
    expect(screen.getByText('Nur für freigeschaltete Veranstalter')).toBeTruthy();
    expect(childMount).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Veranstalter werden').props.href).toBe('/organizer/request');
    expect(screen.getByRole('link', { name: '← Zum Konto' }).props.href).toBe('/account');
    expect(screen.getByRole('link', { name: 'Zum Konto' }).props.href).toBe('/account');
  });
  it('signedOut shows message, no children, sign-in action and account link', async () => {
    mockRole = { status: 'signedOut', role: null, unauthorized: false, reload };
    await show();
    expect(screen.getByText('Nur für freigeschaltete Veranstalter')).toBeTruthy();
    expect(childMount).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('user');
    expect(screen.getByRole('link', { name: '← Zum Konto' }).props.href).toBe('/account');
  });
  it('creator renders children', async () => {
    mockRole = { status: 'ready', role: 'creator', unauthorized: false, reload };
    await show();
    expect(screen.getByText('child-content')).toBeTruthy();
  });
  it('401 shows session expired', async () => {
    mockRole = { status: 'error', role: null, unauthorized: true, reload };
    await show();
    expect(screen.getByText('session-expired:user')).toBeTruthy();
    expect(childMount).not.toHaveBeenCalled();
  });
  it('other error: retry reloads', async () => {
    mockRole = { status: 'error', role: null, unauthorized: false, reload };
    await show();
    await fireEvent.press(screen.getByLabelText('Erneut versuchen'));
    expect(reload).toHaveBeenCalled();
    expect(childMount).not.toHaveBeenCalled();
  });
});
