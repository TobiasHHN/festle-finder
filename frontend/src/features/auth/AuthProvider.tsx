import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';

import { setAdminTokenProvider, setTokenProvider } from '../../api/client';
import { getConfig } from '../../config';
import { type MockRole, isMockSignedIn, mockSignIn, mockSignOut, mockSubscribe } from './mock';
import { type Pool, startSignIn } from './pkce';
import { adminSession, userSession } from './session';

export type AuthStatus = { status: 'signedIn' | 'signedOut' };

export type AuthContextValue = {
  user: AuthStatus;
  admin: AuthStatus;
  signIn: (pool: Pool, mockRole?: MockRole) => Promise<void>;
  signOut: (pool: Pool) => void;
  refreshSession: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function mocksEnabled(): boolean {
  try {
    return getConfig().useMocks;
  } catch {
    return false;
  }
}

function snapshot(mocks: boolean, pool: Pool): AuthStatus {
  const signedIn = mocks
    ? isMockSignedIn(pool)
    : (pool === 'admin' ? adminSession : userSession).isSignedIn();
  return { status: signedIn ? 'signedIn' : 'signedOut' };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const mocks = mocksEnabled();
  const [, setTick] = useState(0);
  const bump = useCallback(() => setTick((n) => n + 1), []);

  // Layout effect: runs before any child's passive effect, so the token providers are set
  // before children issue their first API call (e.g. after a reload with a stored refresh token).
  // React 19 does not warn for useLayoutEffect during server/static rendering.
  useLayoutEffect(() => {
    if (mocks) {
      setTokenProvider(() => 'mock-token');
      setAdminTokenProvider(() => 'mock-token');
      const unsub = mockSubscribe(bump);
      return () => {
        unsub();
        setTokenProvider(null);
        setAdminTokenProvider(null);
      };
    }
    setTokenProvider(() => userSession.getIdToken());
    setAdminTokenProvider(() => adminSession.getIdToken());
    const u1 = userSession.subscribe(bump);
    const u2 = adminSession.subscribe(bump);
    return () => {
      u1();
      u2();
      setTokenProvider(null);
      setAdminTokenProvider(null);
    };
  }, [mocks, bump]);

  const signIn = useCallback(
    async (pool: Pool, mockRole?: MockRole) => {
      if (mocks) {
        mockSignIn(mockRole ?? (pool === 'admin' ? 'admin' : 'viewer'));
        return;
      }
      await startSignIn(pool);
    },
    [mocks],
  );

  const signOut = useCallback(
    (pool: Pool) => {
      if (mocks) mockSignOut(pool);
      else void (pool === 'admin' ? adminSession : userSession).signOut().catch(() => {});
    },
    [mocks],
  );

  const refreshSession = useCallback(async () => {
    if (mocks) return;
    await Promise.all([userSession.refreshSession(), adminSession.refreshSession()]);
  }, [mocks]);

  const userStatus = snapshot(mocks, 'user').status;
  const adminStatus = snapshot(mocks, 'admin').status;
  const value = useMemo<AuthContextValue>(
    () => ({
      user: { status: userStatus },
      admin: { status: adminStatus },
      signIn,
      signOut,
      refreshSession,
    }),
    [userStatus, adminStatus, signIn, signOut, refreshSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
