import { act, renderHook } from '@testing-library/react-native';
import React from 'react';

import { AuthProvider, useAuth } from '../AuthProvider';
import { setMockRole } from '../mock';

jest.mock('../../../config', () => ({ getConfig: () => ({ useMocks: true, apiUrl: '' }) }));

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
