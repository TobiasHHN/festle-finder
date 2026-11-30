import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import Index from '../app/index';
import { searchEvents } from '../src/api/client';

const mockSignIn = jest.fn();
let mockUserStatus = 'signedOut';
let mockRole: string | null = null;
let mockParams: Record<string, string | undefined> = {};
const mockSetParams = jest.fn();
jest.mock('../src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { status: mockUserStatus }, signIn: mockSignIn, signOut: jest.fn() }),
}));
jest.mock('../src/features/auth/useRole', () => ({
  useRole: () => ({ status: 'ready', role: mockRole, unauthorized: false, reload: jest.fn() }),
}));
jest.mock('../src/api/client', () => ({ searchEvents: jest.fn() }));
jest.mock('expo-router', () => {
  const { View } = require('react-native');
  return {
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
      <View testID={`link:${href}`}>{children}</View>
    ),
    useLocalSearchParams: () => mockParams,
    router: { setParams: (...a: unknown[]) => mockSetParams(...a) },
  };
});
jest.mock('../src/features/map/Map', () => ({ __esModule: true, default: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockUserStatus = 'signedOut';
  mockRole = null;
  mockParams = {};
  (searchEvents as jest.Mock).mockResolvedValue({ items: [] });
  Object.defineProperty(global.navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: (_ok: unknown, fail: () => void) => fail() },
  });
});

describe('start screen', () => {
  it('AC-25: anonymous user sees the search and the sign-in control', async () => {
    await render(<Index />);
    expect(await screen.findByText(/im Umkreis von/)).toBeTruthy();
    expect(searchEvents).toHaveBeenCalled();
    expect(screen.getByText('Party Radar')).toBeTruthy();
    expect(screen.getByTestId('link:/')).toBeTruthy();
    await fireEvent.press(screen.getByText('Anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('user');
  });

  it('AC-11: creator sees Meine Veranstaltungen linking to /organizer/events', async () => {
    mockUserStatus = 'signedIn';
    mockRole = 'creator';
    await render(<Index />);
    expect(screen.getByText('Meine Veranstaltungen')).toBeTruthy();
    expect(screen.getByTestId('link:/organizer/events')).toBeTruthy();
  });

  it('AC-11: viewer and signed-out users do not see the link', async () => {
    mockUserStatus = 'signedIn';
    mockRole = 'viewer';
    const first = await render(<Index />);
    expect(screen.queryByText('Meine Veranstaltungen')).toBeNull();
    await first.unmount();
    mockUserStatus = 'signedOut';
    mockRole = null;
    await render(<Index />);
    expect(screen.queryByText('Meine Veranstaltungen')).toBeNull();
  });

  it('AC-28: notice event-deleted is shown and dismissible', async () => {
    mockParams = { notice: 'event-deleted' };
    await render(<Index />);
    expect(await screen.findByText('Veranstaltung entfernt')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Hinweis schließen'));
    expect(screen.queryByText('Veranstaltung entfernt')).toBeNull();
    expect(mockSetParams).toHaveBeenCalledWith({ notice: undefined });
  });

  it('AC-28: no notice without the param', async () => {
    await render(<Index />);
    expect(screen.queryByText('Veranstaltung entfernt')).toBeNull();
  });
});
