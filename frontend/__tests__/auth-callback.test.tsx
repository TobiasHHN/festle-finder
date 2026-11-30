import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { exchangeCodeAsync } from 'expo-auth-session';
import React from 'react';

import AuthCallback from '../app/auth/callback';
import { AuthCallbackError, completeSignIn } from '../src/features/auth/pkce';
import { userSession } from '../src/features/auth/session';

const mockReplace = jest.fn();
const mockSignIn = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  router: { replace: (...a: unknown[]) => mockReplace(...a) },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('../src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ signIn: mockSignIn }),
}));
jest.mock('../src/features/auth/pkce', () => ({
  ...jest.requireActual('../src/features/auth/pkce'),
  completeSignIn: jest.fn(),
}));
jest.mock('../src/features/auth/session', () => ({
  userSession: { setTokens: jest.fn() },
}));

jest.mock('expo-auth-session', () => ({
  ...jest.requireActual('expo-auth-session'),
  exchangeCodeAsync: jest.fn(),
}));

const complete = completeSignIn as jest.Mock;
const exchange = exchangeCodeAsync as jest.Mock;
const actualComplete = jest.requireActual('../src/features/auth/pkce').completeSignIn;
// Runs the real completeSignIn against a fake storage holding a pending request.
function useRealComplete() {
  const data: Record<string, string> = {
    'partyradar.user.pkce': JSON.stringify({ state: 's', codeVerifier: 'v' }),
  };
  const storage = {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void delete data[k],
  };
  complete.mockImplementation((p: 'user' | 'admin', params: object) =>
    actualComplete(p, params, {
      storage,
      origin: 'https://app.test',
      poolConfig: { clientId: 'cid', domain: 'https://auth.test' },
    }),
  );
}
const tokens = { idToken: 'i', accessToken: 'a', refreshToken: 'r', expiresAt: 1 };

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { code: 'c', state: 's' };
});

describe('auth callback', () => {
  it('AC-11: success stores tokens and redirects to /account', async () => {
    complete.mockResolvedValue(tokens);
    await render(<AuthCallback />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/account'));
    expect(userSession.setTokens).toHaveBeenCalledWith(tokens);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith('user', { code: 'c', state: 's', error: undefined });
  });

  it('AC-17: state mismatch shows error and retry, stores nothing', async () => {
    complete.mockRejectedValue(new AuthCallbackError('state_mismatch', 'x'));
    await render(<AuthCallback />);
    expect(await screen.findByText('Anmeldung fehlgeschlagen')).toBeTruthy();
    expect(screen.getByText('Die Anmeldung konnte nicht bestätigt werden.')).toBeTruthy();
    expect(userSession.setTokens).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Erneut anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('user');
  });

  it('AC-17: provider error param shows error, stores nothing', async () => {
    mockParams = { error: 'access_denied' };
    complete.mockRejectedValue(new AuthCallbackError('provider_error', 'x'));
    await render(<AuthCallback />);
    expect(await screen.findByText('Anmeldung fehlgeschlagen')).toBeTruthy();
    expect(screen.getByText('Erneut anmelden')).toBeTruthy();
    expect(userSession.setTokens).not.toHaveBeenCalled();
  });

  it.each([
    ['missing state', { code: 'c' }, 'Die Anmeldung konnte nicht bestätigt werden.'],
    ['missing code', { state: 's' }, 'Es wurde kein Anmeldecode übermittelt.'],
  ])('AC-17: %s shows error and retry, stores nothing, no code exchange', async (_n, params, msg) => {
    mockParams = params;
    useRealComplete();
    await render(<AuthCallback />);
    expect(await screen.findByText('Anmeldung fehlgeschlagen')).toBeTruthy();
    expect(screen.getByText(msg)).toBeTruthy();
    expect(userSession.setTokens).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Erneut anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('user');
  });
});
