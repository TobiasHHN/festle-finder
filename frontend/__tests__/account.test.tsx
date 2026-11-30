import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import Account from '../app/account';

let mockStatus: 'signedIn' | 'signedOut' = 'signedIn';
let mockProfileState: any = { status: 'loading' };
let mockRole: 'viewer' | 'creator' = 'viewer';
const mockSignOut = jest.fn();
const mockSignIn = jest.fn();
const mockGetMe = jest.fn();
const mockCreate = jest.fn();

jest.mock('expo-router', () => ({
  Link: ({ children }: any) => children,
}));
jest.mock('../src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { status: mockStatus }, signIn: mockSignIn, signOut: mockSignOut }),
}));
jest.mock('../src/features/auth/useRole', () => ({
  useRole: () => ({ status: 'ready', role: mockRole, unauthorized: false, reload: jest.fn() }),
}));
jest.mock('../src/features/profile/useProfile', () => ({
  useProfile: () => ({ state: mockProfileState, create: mockCreate, reload: jest.fn() }),
}));
jest.mock('../src/features/organizer/OrganizerStatus', () => {
  const { Text } = require('react-native');
  return { __esModule: true, default: () => <Text>OrganizerStatusStub</Text> };
});
jest.mock('../src/features/profile/ProfileForm', () => {
  const { Text } = require('react-native');
  return { ProfileForm: () => <Text>ProfileFormStub</Text> };
});
jest.mock('../src/ui/SessionExpired', () => {
  const { Text } = require('react-native');
  return { SessionExpired: () => <Text>SessionExpiredStub</Text> };
});
jest.mock('../src/api/client', () => ({ getMe: (...a: unknown[]) => mockGetMe(...a) }));

const profile = { id: 'u1', firstName: 'Ada', lastName: 'Lovelace', createdAt: '', updatedAt: '' };

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = 'signedIn';
  mockRole = 'viewer';
  mockProfileState = { status: 'ready', profile };
});

describe('account screen', () => {
  it('signed out shows sign-in button and no API call', async () => {
    mockStatus = 'signedOut';
    await render(<Account />);
    expect(screen.getByText('Nicht angemeldet')).toBeTruthy();
    expect(screen.getByText('Mein Konto')).toBeTruthy();
    await fireEvent.press(screen.getByText('Anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('user');
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it('loading shows Lädt …', async () => {
    mockProfileState = { status: 'loading' };
    await render(<Account />);
    expect(screen.getByText('Mein Konto')).toBeTruthy();
    expect(screen.getByText('Lädt …')).toBeTruthy();
  });

  it('missing profile shows heading, form and sign-out only', async () => {
    mockProfileState = { status: 'missing' };
    await render(<Account />);
    expect(screen.getByText('ProfileFormStub')).toBeTruthy();
    expect(screen.getByText('Profil anlegen')).toBeTruthy();
    expect(screen.queryByText('Mein Konto')).toBeNull();
    await fireEvent.press(screen.getByText('Abmelden'));
    expect(mockSignOut).toHaveBeenCalledWith('user');
    expect(screen.queryByText('OrganizerStatusStub')).toBeNull();
  });

  it('ready shows greeting, role, organizer status', async () => {
    await render(<Account />);
    expect(screen.getByText('Hallo Ada Lovelace')).toBeTruthy();
    expect(screen.getByText('Rolle: Besucher')).toBeTruthy();
    expect(screen.getByText('OrganizerStatusStub')).toBeTruthy();
    expect(screen.getByText('← Zur Übersicht')).toBeTruthy();
  });

  it('creator role shows Veranstalter', async () => {
    mockRole = 'creator';
    await render(<Account />);
    expect(screen.getByText('Rolle: Veranstalter')).toBeTruthy();
  });

  it('technical details are collapsed and toggle shows sub and groups', async () => {
    mockGetMe.mockResolvedValue({ sub: 'abc-123', groups: ['creator'], issuer: 'iss' });
    await render(<Account />);
    expect(screen.queryByText('Benutzer-ID: abc-123')).toBeNull();
    await fireEvent.press(screen.getByText('Technische Details'));
    expect(await screen.findByText('Benutzer-ID: abc-123')).toBeTruthy();
    expect(screen.getByText('Gruppen: creator')).toBeTruthy();
  });

  it('Abmelden calls signOut for the user pool', async () => {
    await render(<Account />);
    await fireEvent.press(screen.getByText('Abmelden'));
    expect(mockSignOut).toHaveBeenCalledWith('user');
  });

  it('401 shows SessionExpired', async () => {
    mockProfileState = { status: 'error', unauthorized: true };
    await render(<Account />);
    expect(screen.getByText('SessionExpiredStub')).toBeTruthy();
  });

  it('other error shows notice and retry', async () => {
    mockProfileState = { status: 'error', unauthorized: false };
    await render(<Account />);
    expect(screen.getByText('Erneut versuchen')).toBeTruthy();
  });
});
