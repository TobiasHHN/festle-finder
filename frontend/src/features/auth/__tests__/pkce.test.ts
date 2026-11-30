import * as AuthSession from 'expo-auth-session';
import {
  AuthCallbackError,
  completeSignIn,
  discoveryFor,
  logoutUrl,
  redirectUriFor,
  refreshTokens,
  revokeToken,
  startSignIn,
} from '../pkce';

jest.mock('expo-crypto', () => {
  const nodeCrypto = jest.requireActual('crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    CryptoEncoding: { BASE64: 'base64', HEX: 'hex' },
    getRandomValues: (a: Uint8Array) => nodeCrypto.randomFillSync(a),
    getRandomBytes: (n: number) => new Uint8Array(nodeCrypto.randomBytes(n)),
    getRandomBytesAsync: async (n: number) => new Uint8Array(nodeCrypto.randomBytes(n)),
    digestStringAsync: async (_a: string, data: string) =>
      nodeCrypto.createHash('sha256').update(data).digest('base64'),
  };
});

jest.mock('expo-auth-session', () => {
  const actual = jest.requireActual('expo-auth-session');
  return { ...actual, exchangeCodeAsync: jest.fn(), refreshAsync: jest.fn(), revokeAsync: jest.fn() };
});

const exchange = AuthSession.exchangeCodeAsync as jest.Mock;
const refresh = AuthSession.refreshAsync as jest.Mock;
const revoke = AuthSession.revokeAsync as jest.Mock;

const ORIGIN = 'https://app.example.com';
const cfgs = {
  user: { domain: 'https://user.auth.example.com', clientId: 'user-client' },
  admin: { domain: 'https://admin.auth.example.com', clientId: 'admin-client' },
};

function makeStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

function deps(pool: 'user' | 'admin', storage = makeStorage(), navigate = jest.fn()) {
  return { poolConfig: cfgs[pool], storage, navigate, origin: ORIGIN };
}

beforeEach(() => jest.resetAllMocks());

describe('helpers', () => {
  it('builds discovery and redirect URIs', () => {
    expect(discoveryFor('https://d')).toEqual({
      authorizationEndpoint: 'https://d/oauth2/authorize',
      tokenEndpoint: 'https://d/oauth2/token',
      revocationEndpoint: 'https://d/oauth2/revoke',
      endSessionEndpoint: 'https://d/logout',
    });
    expect(redirectUriFor('user', ORIGIN)).toBe(`${ORIGIN}/auth/callback`);
    expect(redirectUriFor('admin', ORIGIN)).toBe(`${ORIGIN}/admin/auth/callback`);
  });

  it('builds logout URLs per pool', () => {
    expect(logoutUrl('user', ORIGIN, deps('user'))).toBe(
      `https://user.auth.example.com/logout?client_id=user-client&logout_uri=${encodeURIComponent(ORIGIN + '/')}`,
    );
    expect(logoutUrl('admin', ORIGIN, deps('admin'))).toBe(
      `https://admin.auth.example.com/logout?client_id=admin-client&logout_uri=${encodeURIComponent(ORIGIN + '/admin/login')}`,
    );
  });
});

describe.each(['user', 'admin'] as const)('startSignIn (%s)', (pool) => {
  it('builds a PKCE authorize URL, stores state+verifier in sessionStorage and navigates', async () => {
    const d = deps(pool);
    const url = await startSignIn(pool, d);
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(`${cfgs[pool].domain}/oauth2/authorize`);
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('code_challenge')).toBeTruthy();
    expect(u.searchParams.get('client_id')).toBe(cfgs[pool].clientId);
    expect(u.searchParams.get('redirect_uri')).toBe(redirectUriFor(pool, ORIGIN));
    const state = u.searchParams.get('state');
    expect(state).toBeTruthy();

    const stored = JSON.parse(d.storage.m.get(`partyradar.${pool}.pkce`)!);
    expect(stored.state).toBe(state);
    expect(stored.codeVerifier).toBeTruthy();
    expect(stored.pool).toBe(pool);
    expect(d.navigate).toHaveBeenCalledWith(url);
  });

  it('does not use localStorage', async () => {
    const ls = { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() };
    (globalThis as any).localStorage = ls;
    await startSignIn(pool, deps(pool));
    expect(ls.setItem).not.toHaveBeenCalled();
    delete (globalThis as any).localStorage;
  });
});

describe('completeSignIn', () => {
  async function pending(pool: 'user' | 'admin') {
    const d = deps(pool);
    await startSignIn(pool, d);
    const stored = JSON.parse(d.storage.m.get(`partyradar.${pool}.pkce`)!);
    return { d, stored };
  }

  it('exchanges the code with the stored verifier and identical redirectUri', async () => {
    const { d, stored } = await pending('user');
    exchange.mockResolvedValue({ idToken: 'i', accessToken: 'a', refreshToken: 'r', expiresIn: 3600, issuedAt: 1000 });
    const tokens = await completeSignIn('user', { code: 'c', state: stored.state }, d);
    expect(exchange).toHaveBeenCalledTimes(1);
    const [req, disc] = exchange.mock.calls[0];
    expect(req).toEqual({
      clientId: 'user-client',
      code: 'c',
      redirectUri: redirectUriFor('user', ORIGIN),
      extraParams: { code_verifier: stored.codeVerifier },
    });
    expect(disc.tokenEndpoint).toBe(`${cfgs.user.domain}/oauth2/token`);
    expect(tokens).toEqual({ idToken: 'i', accessToken: 'a', refreshToken: 'r', expiresAt: (1000 + 3600) * 1000 });
    expect(d.storage.m.has('partyradar.user.pkce')).toBe(false);
  });

  it.each([
    ['state mismatch', { code: 'c', state: 'wrong' }, 'state_mismatch'],
    ['missing state', { code: 'c' }, 'state_mismatch'],
    ['provider error', { error: 'access_denied', state: 'x' }, 'provider_error'],
    ['missing code', { state: 'x' }, 'missing_code'],
  ])('rejects on %s without exchanging and clears pending entry', async (_n, params, code) => {
    const { d } = await pending('admin');
    await expect(completeSignIn('admin', params, d)).rejects.toMatchObject({
      name: 'AuthCallbackError',
      code,
    });
    expect(exchange).not.toHaveBeenCalled();
    expect(d.storage.m.has('partyradar.admin.pkce')).toBe(false);
  });

  it('rejects when there is no pending request', async () => {
    const p = completeSignIn('user', { code: 'c', state: 's' }, deps('user'));
    await expect(p).rejects.toBeInstanceOf(AuthCallbackError);
    await expect(p).rejects.toMatchObject({ code: 'no_pending_request' });
    expect(exchange).not.toHaveBeenCalled();
  });
});

describe.each(['user', 'admin'] as const)('revokeToken (%s)', (pool) => {
  it('AC-16: revokes the refresh token at the pool revoke endpoint without a client secret', async () => {
    revoke.mockResolvedValue(true);
    await revokeToken(pool, 'the-refresh-token', deps(pool));
    expect(revoke).toHaveBeenCalledTimes(1);
    const [req, disc] = revoke.mock.calls[0];
    expect(req).toEqual({
      clientId: cfgs[pool].clientId,
      token: 'the-refresh-token',
      tokenTypeHint: AuthSession.TokenTypeHint.RefreshToken,
    });
    expect(req).not.toHaveProperty('clientSecret');
    expect(disc.revocationEndpoint).toBe(`${cfgs[pool].domain}/oauth2/revoke`);
    expect(disc).toEqual(discoveryFor(cfgs[pool].domain));
  });
});

describe('refreshTokens', () => {
  it('keeps the old refresh token when none is returned', async () => {
    refresh.mockResolvedValue({ accessToken: 'a2', expiresIn: 10, issuedAt: 5 });
    const t = await refreshTokens('user', 'old-r', deps('user'));
    expect(refresh).toHaveBeenCalledWith({ clientId: 'user-client', refreshToken: 'old-r' }, expect.objectContaining({ tokenEndpoint: `${cfgs.user.domain}/oauth2/token` }));
    expect(t.refreshToken).toBe('old-r');
    expect(t.accessToken).toBe('a2');
    expect(t.expiresAt).toBe(15000);
  });

  it('uses the new refresh token when returned', async () => {
    refresh.mockResolvedValue({ accessToken: 'a', refreshToken: 'new-r', expiresIn: 1, issuedAt: 1 });
    expect((await refreshTokens('admin', 'old', deps('admin'))).refreshToken).toBe('new-r');
  });
});
