import {
  AuthRequest,
  DiscoveryDocument,
  ResponseType,
  exchangeCodeAsync,
  TokenTypeHint,
  refreshAsync,
  revokeAsync,
} from 'expo-auth-session';
import { CognitoPoolConfig, getConfig } from '../../config';

// Web, full-page redirect PKCE flow (spec 002, plan R-5). No promptAsync, no
// maybeCompleteAuthSession. Pending request lives in sessionStorage only.
export type Pool = 'user' | 'admin';

export type AuthCallbackErrorCode =
  | 'state_mismatch'
  | 'missing_code'
  | 'provider_error'
  | 'no_pending_request';

export class AuthCallbackError extends Error {
  readonly code: AuthCallbackErrorCode;
  constructor(code: AuthCallbackErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'AuthCallbackError';
    this.code = code;
  }
}

export type TokenSet = {
  idToken: string | undefined;
  accessToken: string;
  refreshToken: string | undefined;
  expiresAt: number; // ms since epoch
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type PkceDeps = {
  poolConfig?: CognitoPoolConfig;
  storage?: StorageLike;
  navigate?: (url: string) => void;
  origin?: string;
};

const SCOPES = ['openid', 'email', 'profile'];
const storageKey = (pool: Pool) => `partyradar.${pool}.pkce`;

function poolConfig(pool: Pool, deps?: PkceDeps): CognitoPoolConfig {
  return deps?.poolConfig ?? getConfig().cognito[pool];
}
function storageOf(deps?: PkceDeps): StorageLike {
  return deps?.storage ?? window.sessionStorage;
}
function originOf(deps?: PkceDeps): string {
  return deps?.origin ?? window.location.origin;
}

export function discoveryFor(domain: string): DiscoveryDocument {
  return {
    authorizationEndpoint: `${domain}/oauth2/authorize`,
    tokenEndpoint: `${domain}/oauth2/token`,
    revocationEndpoint: `${domain}/oauth2/revoke`,
    endSessionEndpoint: `${domain}/logout`,
  };
}

export function redirectUriFor(pool: Pool, origin: string = window.location.origin): string {
  return pool === 'admin' ? `${origin}/admin/auth/callback` : `${origin}/auth/callback`;
}

export async function startSignIn(pool: Pool, deps?: PkceDeps): Promise<string> {
  const cfg = poolConfig(pool, deps);
  const req = new AuthRequest({
    clientId: cfg.clientId,
    redirectUri: redirectUriFor(pool, originOf(deps)),
    scopes: SCOPES,
    responseType: ResponseType.Code,
    usePKCE: true,
  });
  const url = await req.makeAuthUrlAsync(discoveryFor(cfg.domain));
  storageOf(deps).setItem(
    storageKey(pool),
    JSON.stringify({ state: req.state, codeVerifier: req.codeVerifier, pool }),
  );
  (deps?.navigate ?? ((u: string) => window.location.assign(u)))(url);
  return url;
}

export async function completeSignIn(
  pool: Pool,
  params: { code?: string; state?: string; error?: string },
  deps?: PkceDeps,
): Promise<TokenSet> {
  const storage = storageOf(deps);
  const raw = storage.getItem(storageKey(pool));
  storage.removeItem(storageKey(pool));

  if (params.error) throw new AuthCallbackError('provider_error');
  if (!params.code) throw new AuthCallbackError('missing_code');
  let pending: { state?: string; codeVerifier?: string } | null = null;
  try {
    pending = raw ? JSON.parse(raw) : null;
  } catch {
    pending = null;
  }
  if (!pending?.state || !pending.codeVerifier) throw new AuthCallbackError('no_pending_request');
  if (!params.state || params.state !== pending.state) throw new AuthCallbackError('state_mismatch');

  const cfg = poolConfig(pool, deps);
  const res = await exchangeCodeAsync(
    {
      clientId: cfg.clientId,
      code: params.code,
      redirectUri: redirectUriFor(pool, originOf(deps)),
      extraParams: { code_verifier: pending.codeVerifier },
    },
    discoveryFor(cfg.domain),
  );
  return toTokenSet(res);
}

export async function refreshTokens(
  pool: Pool,
  refreshToken: string,
  deps?: PkceDeps,
): Promise<TokenSet> {
  const cfg = poolConfig(pool, deps);
  const res = await refreshAsync({ clientId: cfg.clientId, refreshToken }, discoveryFor(cfg.domain));
  return toTokenSet(res, refreshToken);
}

// Public client, no secret: only clientId + token. Never log the token.
export async function revokeToken(pool: Pool, refreshToken: string, deps?: PkceDeps): Promise<void> {
  const cfg = poolConfig(pool, deps);
  await revokeAsync(
    { clientId: cfg.clientId, token: refreshToken, tokenTypeHint: TokenTypeHint.RefreshToken },
    discoveryFor(cfg.domain),
  );
}

export function logoutUrl(pool: Pool, origin?: string, deps?: PkceDeps): string {
  const cfg = poolConfig(pool, deps);
  const o = origin ?? originOf(deps);
  const logoutUri = pool === 'admin' ? `${o}/admin/login` : `${o}/`;
  return `${cfg.domain}/logout?client_id=${encodeURIComponent(cfg.clientId)}&logout_uri=${encodeURIComponent(logoutUri)}`;
}

function toTokenSet(
  res: { idToken?: string; accessToken: string; refreshToken?: string; expiresIn?: number; issuedAt?: number },
  fallbackRefresh?: string,
): TokenSet {
  return {
    idToken: res.idToken,
    accessToken: res.accessToken,
    refreshToken: res.refreshToken ?? fallbackRefresh,
    expiresAt: ((res.issuedAt ?? Math.floor(Date.now() / 1000)) + (res.expiresIn ?? 0)) * 1000,
  };
}
