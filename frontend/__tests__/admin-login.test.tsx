import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import AdminLogin from '../app/admin/login';

let mockStatus: string = 'signedOut';
const mockSignIn = jest.fn();

jest.mock('expo-router', () => {
  const { Text } = require('react-native');
  return { Redirect: ({ href }: { href: string }) => <Text>{`redirect:${href}`}</Text> };
});
jest.mock('../src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { status: 'signedOut' }, admin: { status: mockStatus }, signIn: mockSignIn, signOut: jest.fn() }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = 'signedOut';
});

describe('admin login screen', () => {
  it('AC-24: signed in redirects to /admin', async () => {
    mockStatus = 'signedIn';
    await render(<AdminLogin />);
    expect(screen.getByText('redirect:/admin')).toBeTruthy();
  });

  it('signed out shows heading, MFA hint and sign-in button calling signIn(admin)', async () => {
    await render(<AdminLogin />);
    expect(screen.getByText('Admin-Anmeldung')).toBeTruthy();
    expect(screen.getByText(/Authenticator-App/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Als Admin anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('admin');
  });
});
