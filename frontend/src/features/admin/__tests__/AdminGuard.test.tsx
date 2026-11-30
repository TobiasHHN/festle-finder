import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { AdminGuard } from '../AdminGuard';

let mockStatus: string = 'signedOut';

jest.mock('expo-router', () => {
  const { Text: T } = require('react-native');
  return { Redirect: ({ href }: { href: string }) => <T>{`redirect:${href}`}</T> };
});
jest.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ admin: { status: mockStatus } }),
}));

describe('AdminGuard', () => {
  it('AC-24: signed out redirects to /admin/login', async () => {
    mockStatus = 'signedOut';
    await render(
      <AdminGuard>
        <Text>secret</Text>
      </AdminGuard>,
    );
    expect(screen.getByText('redirect:/admin/login')).toBeTruthy();
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('signed in renders children', async () => {
    mockStatus = 'signedIn';
    await render(
      <AdminGuard>
        <Text>secret</Text>
      </AdminGuard>,
    );
    expect(screen.getByText('secret')).toBeTruthy();
  });
});
