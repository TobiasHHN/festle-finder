import { Pool, PkceDeps, TokenSet, logoutUrl, refreshTokens, revokeToken } from './pkce';

// Per-pool session (spec 002 AC-15/16/18/20). Id/access token and expiry live in
// memory only. The refresh token lives in sessionStorage, never localStorage.
// Expiry comes solely from TokenSet.expiresAt; tokens are never decoded or logged.

export const REFRESH_SKEW_MS = 5 * 60 * 1000;

export type SessionDeps = PkceDeps & {
  now?: () => number;
  refresh?: (pool: Pool, refreshToken: string, deps?: PkceDeps) => Promise<TokenSet>;
  revoke?: (pool: Pool, refreshToken: string, deps?: PkceDeps) => Promise<void>;
};

const REVOKE_TIMEOUT_MS = 3000;

type Listener = () => void;

export const refreshStorageKey = (pool: Pool) => `partyradar.${pool}.refresh`;

export class SessionStore {
  private idToken: string | undefined;
  private accessToken: string | undefined;
  private expiresAt = 0;
  private inFlight: Promise<boolean> | null = null;
  private signingOut: Promise<void> | null = null;
  // Incremented on clear(); a refresh started under an older generation is dropped.
  private generation = 0;
  private listeners = new Set<Listener>();

  constructor(
    readonly pool: Pool,
    private readonly deps: SessionDeps = {},
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private storage() {
    return this.deps.storage ?? window.sessionStorage;
  }

  private storedRefresh(): string | null {
    try {
      return this.storage().getItem(refreshStorageKey(this.pool));
    } catch {
      return null;
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setTokens(tokens: TokenSet): void {
    this.idToken = tokens.idToken;
    this.accessToken = tokens.accessToken;
    this.expiresAt = tokens.expiresAt;
    try {
      if (tokens.refreshToken) {
        this.storage().setItem(refreshStorageKey(this.pool), tokens.refreshToken);
      }
    } catch {
      // storage unavailable: session stays in memory only
    }
    this.notify();
  }

  isSignedIn(): boolean {
    return this.accessToken !== undefined || this.storedRefresh() !== null;
  }

  getAccessToken(): string | null {
    return this.accessToken ?? null;
  }

  async getIdToken(): Promise<string | null> {
    const hasSession = this.accessToken !== undefined;
    if (!hasSession || this.expiresAt - this.now() < REFRESH_SKEW_MS) {
      if (!hasSession && this.storedRefresh() === null) return null;
      const ok = await this.refreshSession();
      if (!ok) return null;
    }
    return this.idToken ?? null;
  }

  // Forces a refresh; concurrent calls share one in-flight request.
  refreshSession(): Promise<boolean> {
    if (this.inFlight) return this.inFlight;
    const rt = this.storedRefresh();
    if (!rt) {
      this.clear();
      return Promise.resolve(false);
    }
    const refresh = this.deps.refresh ?? refreshTokens;
    const gen = this.generation;
    this.inFlight = (async () => {
      try {
        const tokens = await refresh(this.pool, rt, this.deps);
        if (gen !== this.generation) return false;
        this.setTokens(tokens);
        return true;
      } catch {
        if (gen === this.generation) this.clear();
        return false;
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  clear(): void {
    this.generation++;
    this.idToken = undefined;
    this.accessToken = undefined;
    this.expiresAt = 0;
    try {
      this.storage().removeItem(refreshStorageKey(this.pool));
    } catch {
      // ignore
    }
    this.notify();
  }

  // Clears local tokens first (UI is signed out immediately), then revokes the
  // refresh token (best effort, bounded wait) and sends the browser to the Hosted
  // UI /logout. A failed revoke never blocks sign-out. A second call while one is
  // pending returns the same promise (no second revoke or navigation).
  signOut(): Promise<void> {
    if (this.signingOut) return this.signingOut;
    const rt = this.storedRefresh();
    this.clear();
    const p = (async () => {
      if (rt) {
        const revoke = this.deps.revoke ?? revokeToken;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            revoke(this.pool, rt, this.deps),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, REVOKE_TIMEOUT_MS);
            }),
          ]);
        } catch {
          // ignore: sign-out proceeds
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      const url = logoutUrl(this.pool, undefined, this.deps);
      (this.deps.navigate ?? ((u: string) => window.location.assign(u)))(url);
    })().finally(() => {
      this.signingOut = null;
    });
    this.signingOut = p;
    return p;
  }
}

export function createSessionStore(pool: Pool, deps?: SessionDeps): SessionStore {
  return new SessionStore(pool, deps);
}

export const userSession = createSessionStore('user');
export const adminSession = createSessionStore('admin');
