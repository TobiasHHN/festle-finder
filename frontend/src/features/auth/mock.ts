// Mock session for EXPO_PUBLIC_USE_MOCKS=true. No network, no redirect, no real tokens.

export type MockRole = 'viewer' | 'creator' | 'admin';
export type MockPool = 'user' | 'admin';

type Listener = () => void;

let userRole: 'viewer' | 'creator' | null = null;
let adminSignedIn = false;
const listeners = new Set<Listener>();

function notify(): void {
  listeners.forEach((l) => l());
}

export function mockSubscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function mockSignIn(role: MockRole): void {
  if (role === 'admin') adminSignedIn = true;
  else userRole = role;
  notify();
}

export function mockSignOut(pool: MockPool): void {
  if (pool === 'admin') adminSignedIn = false;
  else userRole = null;
  notify();
}

export function isMockSignedIn(pool: MockPool): boolean {
  return pool === 'admin' ? adminSignedIn : userRole !== null;
}

// Current user-pool mock role (null when signed out); used by the /me mock.
export function getMockRole(): 'viewer' | 'creator' | null {
  return userRole;
}

export function setMockRole(role: MockRole | null): void {
  if (role === null) {
    userRole = null;
    adminSignedIn = false;
  } else {
    mockSignIn(role);
    return;
  }
  notify();
}
