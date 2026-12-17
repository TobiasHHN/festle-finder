import { act, render, renderHook, waitFor } from '@testing-library/react-native';
import React, { useEffect } from 'react';

import { getAdminMe, getMe, setAdminTokenProvider, setTokenProvider } from '../../../api/client';
import { AuthProvider, useAuth } from '../AuthProvider';
import { setMockRole } from '../mock';
import { refreshTokens } from '../pkce';
import { refreshStorageKey } from '../session';

let mockUseMocks = true;
jest.mock('../../../config', () => ({
  getConfig: () => ({ useMocks: mockUseMocks, apiUrl: 'https://api.test' }),
}));
jest.mock('../pkce', () => ({
  ...jest.requireActual('../pkce'),
  refreshTokens: jest.fn(),
}));

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

afterEach(() => setMockRole(null));

describe('AuthProvider in mock mode (AC-19)', () => {
  it('flips status on signIn / signOut without fetch', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    const { result } = await renderHook(() => useAuth(), { wrapper });
    expect(result.current.user.status).toBe('signedOut');
    await act(async () => {
      await result.current.signIn('user', 'creator');
    });
    expect(result.current.user.status).toBe('signedIn');
    expect(result.current.admin.status).toBe('signedOut');
    await act(async () => {
      await result.current.signIn('admin');
    });
    expect(result.current.admin.status).toBe('signedIn');
    await act(async () => result.current.signOut('user'));
    expect(result.current.user.status).toBe('signedOut');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('AuthProvider token providers before child effects (AC-16, AC-18)', () => {
  const store = new Map<string, string>();
  const originalWindow = (globalThis as { window?: unknown }).window;
  const refreshMock = refreshTokens as jest.Mock;

  beforeEach(() => {
    mockUseMocks = false;
    store.clear();
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    };
    refreshMock.mockReset();
    refreshMock.mockImplementation(async (pool: string, rt: string) => ({
      idToken: `id-${pool}`,
      accessToken: `access-${pool}`,
      refreshToken: rt,
      expiresAt: Date.now() + 3600_000,
    }));
  });

  afterEach(() => {
    mockUseMocks = true;
    (globalThis as { window?: unknown }).window = originalWindow;
    setTokenProvider(null);
    setAdminTokenProvider(null);
  });

  it.each([
    ['user', '/me', getMe],
    ['admin', '/admin/me', getAdminMe],
  ] as const)('child calling the API in its first effect sends a refreshed Bearer (%s)', async (pool, path, call) => {
    store.set(refreshStorageKey(pool), 'stored-refresh');
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => '{}',
      json: async () => ({}),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    function Child() {
      useEffect(() => {
        void call().catch(() => {});
      }, []);
      return null;
    }
    await render(
      <AuthProvider>
        <Child />
      </AuthProvider>,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(refreshMock).toHaveBeenCalledWith(pool, 'stored-refresh', expect.anything());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe(`https://api.test${path}`);
    expect(init.headers.Authorization).toBe(`Bearer id-${pool}`);
  });
});
