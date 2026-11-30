import { TokenSet } from '../pkce';
import { createSessionStore, refreshStorageKey } from '../session';

const cfgs = {
  user: { domain: 'https://user.auth.example.com', clientId: 'user-client' },
  admin: { domain: 'https://admin.auth.example.com', clientId: 'admin-client' },
};
const ORIGIN = 'https://app.example.com';
const T0 = 1_000_000_000_000;
const MIN = 60_000;

function makeStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: jest.fn((k: string, v: string) => void m.set(k, v)),
    removeItem: (k: string) => void m.delete(k),
  };
}

function tokens(over: Partial<TokenSet> = {}): TokenSet {
  return { idToken: 'id1', accessToken: 'ac1', refreshToken: 'rt1', expiresAt: T0 + 60 * MIN, ...over };
}

function setup(pool: 'user' | 'admin' = 'user', refresh = jest.fn(), revoke = jest.fn().mockResolvedValue(undefined)) {
  const storage = makeStorage();
  const navigate = jest.fn();
  const clock = { t: T0 };
  const store = createSessionStore(pool, {
    poolConfig: cfgs[pool],
    storage,
    navigate,
    origin: ORIGIN,
    now: () => clock.t,
    refresh,
    revoke,
  });
  return { store, storage, navigate, clock, refresh, revoke };
}

describe('SessionStore', () => {
  it('returns a fresh token without refreshing', async () => {
    const { store, refresh } = setup();
    store.setTokens(tokens());
    expect(await store.getIdToken()).toBe('id1');
    expect(refresh).not.toHaveBeenCalled();
    expect(store.isSignedIn()).toBe(true);
  });

  it('returns null when signed out', async () => {
    const { store, refresh } = setup();
    expect(await store.getIdToken()).toBeNull();
    expect(store.isSignedIn()).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes exactly once for 3 concurrent calls when < 5 min left', async () => {
    const refresh = jest.fn().mockResolvedValue(tokens({ idToken: 'id2', refreshToken: 'rt2' }));
    const { store, storage } = setup('user', refresh);
    store.setTokens(tokens({ expiresAt: T0 + 4 * MIN }));
    const r = await Promise.all([store.getIdToken(), store.getIdToken(), store.getIdToken()]);
    expect(r).toEqual(['id2', 'id2', 'id2']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0][0]).toBe('user');
    expect(refresh.mock.calls[0][1]).toBe('rt1');
    expect(storage.m.get(refreshStorageKey('user'))).toBe('rt2');
  });

  it('clears memory and storage and returns null when refresh fails', async () => {
    const refresh = jest.fn().mockRejectedValue(new Error('invalid_grant'));
    const { store, storage } = setup('user', refresh);
    store.setTokens(tokens({ expiresAt: T0 + MIN }));
    expect(await store.getIdToken()).toBeNull();
    expect(storage.m.size).toBe(0);
    expect(store.isSignedIn()).toBe(false);
    expect(store.getAccessToken()).toBeNull();
  });

  it('refreshes on reload when only a stored refresh token exists', async () => {
    const refresh = jest.fn().mockResolvedValue(tokens({ idToken: 'idR' }));
    const { store, storage } = setup('user', refresh);
    storage.m.set(refreshStorageKey('user'), 'stored-rt');
    expect(store.isSignedIn()).toBe(true);
    expect(await store.getIdToken()).toBe('idR');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0][1]).toBe('stored-rt');
  });

  it('refreshSession forces a refresh even with a fresh token', async () => {
    const refresh = jest.fn().mockResolvedValue(tokens({ idToken: 'id9' }));
    const { store } = setup('user', refresh);
    store.setTokens(tokens());
    expect(await store.refreshSession()).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await store.getIdToken()).toBe('id9');
  });

  it('refreshSession returns false and clears on failure', async () => {
    const refresh = jest.fn().mockRejectedValue(new Error('x'));
    const { store } = setup('user', refresh);
    store.setTokens(tokens());
    expect(await store.refreshSession()).toBe(false);
    expect(store.isSignedIn()).toBe(false);
  });

  it('signOut clears, notifies, and navigates to the pool logout URL', async () => {
    const { store, storage, navigate } = setup('admin');
    const l = jest.fn();
    store.setTokens(tokens());
    store.subscribe(l);
    await store.signOut();
    expect(storage.m.size).toBe(0);
    expect(store.isSignedIn()).toBe(false);
    expect(l).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(
      `${cfgs.admin.domain}/logout?client_id=admin-client&logout_uri=${encodeURIComponent(`${ORIGIN}/admin/login`)}`,
    );
  });

  it('signOut revokes the refresh token for the right pool (user and admin)', async () => {
    for (const pool of ['user', 'admin'] as const) {
      const { store, revoke, navigate } = setup(pool);
      store.setTokens(tokens({ refreshToken: `rt-${pool}` }));
      await store.signOut();
      expect(revoke).toHaveBeenCalledTimes(1);
      expect(revoke.mock.calls[0][0]).toBe(pool);
      expect(revoke.mock.calls[0][1]).toBe(`rt-${pool}`);
      expect(revoke.mock.calls[0][2].poolConfig).toEqual(cfgs[pool]);
      expect(navigate).toHaveBeenCalledTimes(1);
    }
  });

  it('signOut still signs out when revoke fails', async () => {
    const revoke = jest.fn().mockRejectedValue(new Error('network'));
    const { store, storage, navigate } = setup('user', jest.fn(), revoke);
    store.setTokens(tokens());
    await store.signOut();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(storage.m.size).toBe(0);
    expect(store.getAccessToken()).toBeNull();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('signOut does not call revoke without a refresh token', async () => {
    const { store, revoke, navigate } = setup('user');
    store.setTokens(tokens({ refreshToken: undefined }));
    await store.signOut();
    expect(revoke).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('keeps user and admin sessions independent', async () => {
    const u = setup('user');
    const a = setup('admin');
    u.store.setTokens(tokens({ idToken: 'U', refreshToken: 'ru' }));
    a.store.setTokens(tokens({ idToken: 'A', refreshToken: 'ra' }));
    await a.store.signOut();
    expect(await u.store.getIdToken()).toBe('U');
    expect(u.storage.m.get(refreshStorageKey('user'))).toBe('ru');
    expect(a.store.isSignedIn()).toBe(false);
    expect(u.navigate).not.toHaveBeenCalled();
  });

  it('writes the refresh token to sessionStorage key and never to localStorage', () => {
    const local = { setItem: jest.fn(), getItem: jest.fn(), removeItem: jest.fn() };
    const prev = (globalThis as any).localStorage;
    Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
    try {
      const { store, storage } = setup('user');
      store.setTokens(tokens());
      expect(storage.setItem).toHaveBeenCalledWith('partyradar.user.refresh', 'rt1');
      expect(local.setItem).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: prev, configurable: true });
    }
  });

  it('notifies listeners on setTokens and signOut, and supports unsubscribe', async () => {
    const { store } = setup();
    const l = jest.fn();
    const off = store.subscribe(l);
    store.setTokens(tokens());
    expect(l).toHaveBeenCalledTimes(1);
    await store.signOut();
    expect(l).toHaveBeenCalledTimes(2);
    off();
    store.setTokens(tokens());
    expect(l).toHaveBeenCalledTimes(2);
  });

  it('signOut clears storage and notifies before revoke resolves', async () => {
    let release!: () => void;
    const revoke = jest.fn((..._a: unknown[]) => new Promise<void>((r) => (release = r)));
    const { store, storage, navigate } = setup('user', jest.fn(), revoke);
    store.setTokens(tokens());
    const l = jest.fn();
    store.subscribe(l);
    const p = store.signOut();
    expect(storage.m.size).toBe(0);
    expect(store.isSignedIn()).toBe(false);
    expect(l).toHaveBeenCalledTimes(1);
    expect(revoke.mock.calls[0][1]).toBe('rt1');
    expect(navigate).not.toHaveBeenCalled();
    release();
    await p;
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('second signOut while pending is a no-op (one revoke, one navigation)', async () => {
    let release!: () => void;
    const revoke = jest.fn((..._a: unknown[]) => new Promise<void>((r) => (release = r)));
    const { store, navigate } = setup('user', jest.fn(), revoke);
    store.setTokens(tokens());
    const p1 = store.signOut();
    const p2 = store.signOut();
    release();
    await Promise.all([p1, p2]);
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('drops an in-flight refresh that resolves after signOut', async () => {
    let resolveRefresh!: (t: TokenSet) => void;
    const refresh = jest.fn(() => new Promise<TokenSet>((r) => (resolveRefresh = r)));
    const { store, storage } = setup('user', refresh);
    store.setTokens(tokens({ expiresAt: T0 + MIN }));
    const rp = store.refreshSession();
    await store.signOut();
    resolveRefresh(tokens({ idToken: 'late', refreshToken: 'late-rt' }));
    expect(await rp).toBe(false);
    expect(storage.m.size).toBe(0);
    expect(store.getAccessToken()).toBeNull();
    expect(store.isSignedIn()).toBe(false);
  });
});
