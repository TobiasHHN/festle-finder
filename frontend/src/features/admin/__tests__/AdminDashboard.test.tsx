import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { ApiError } from '../../../api/errors';
import { AdminDashboard } from '../AdminDashboard';

const mockGetAdminMe = jest.fn();
const mockSignOut = jest.fn();
const mockPush = jest.fn();

jest.mock('../../../api/client', () => ({ getAdminMe: (...a: unknown[]) => mockGetAdminMe(...a) }));
jest.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ admin: { status: 'signedIn' }, signIn: jest.fn(), signOut: mockSignOut }),
}));
jest.mock('expo-router', () => {
  const R = require('react');
  return {
    useRouter: () => ({ replace: jest.fn(), push: mockPush }),
    Link: ({ href, children }: { href: string; children: React.ReactElement }) =>
      R.cloneElement(children, { onPress: () => mockPush(href) }),
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAdminMe.mockResolvedValue({ sub: 'adm-1', issuer: 'x' });
});

describe('AdminDashboard', () => {
  it('AC-24: shows title, admin id and moderation card linking to /', async () => {
    await render(<AdminDashboard />);
    expect(screen.getByText('Administration')).toBeTruthy();
    expect(await screen.findByText('Admin-ID: adm-1')).toBeTruthy();
    expect(screen.getByText('Veranstaltungen moderieren')).toBeTruthy();
    expect(screen.getByText('Veranstaltungen werden auf ihrer Detailseite gelöscht.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Zur Veranstaltungsübersicht'));
    expect(mockPush).toHaveBeenCalledWith('/');
  });

  it('renders the requests slot under its heading', async () => {
    await render(<AdminDashboard requests={<Text>slot-content</Text>} />);
    expect(screen.getByText('Veranstalter-Anfragen')).toBeTruthy();
    expect(screen.getByText('slot-content')).toBeTruthy();
    await screen.findByText('Admin-ID: adm-1');
  });

  it('sign-out calls signOut(admin)', async () => {
    await render(<AdminDashboard />);
    await fireEvent.press(screen.getByText('Abmelden'));
    expect(mockSignOut).toHaveBeenCalledWith('admin');
    await screen.findByText('Admin-ID: adm-1');
  });

  it('401 shows SessionExpired', async () => {
    mockGetAdminMe.mockRejectedValue(new ApiError(401, 'unauthorized', 'x'));
    await render(<AdminDashboard />);
    expect(await screen.findByText('Sitzung abgelaufen')).toBeTruthy();
  });

  it('other errors show a German message', async () => {
    mockGetAdminMe.mockRejectedValue(new Error('boom'));
    await render(<AdminDashboard />);
    expect(await screen.findByText('Das Admin-Konto konnte nicht geladen werden.')).toBeTruthy();
  });
});
