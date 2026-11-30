import { useCallback, useEffect, useRef, useState } from 'react';

import { getMe, getMyOrganizerRequest } from '../../api/client';
import { ApiError } from '../../api/errors';
import { useAuth } from '../auth/AuthProvider';
import { useRole } from '../auth/useRole';

export type OrganizerStatusState =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'pending'; createdAt: string }
  | { kind: 'rejected' }
  | { kind: 'approved' }
  | { kind: 'needsRelogin' }
  | { kind: 'creator'; justApproved: boolean }
  | { kind: 'error'; unauthorized: boolean };

const LOADING: OrganizerStatusState = { kind: 'loading' };

/**
 * Organizer request status for /account (AC-8, AC-10, ADR-005).
 *
 * Creators are resolved from the role alone (no request call). For viewers the request is
 * fetched; `approved` while the token still lacks the `creator` group triggers exactly one
 * `refreshSession()` + role reload (guarded by a ref, so there is never a second refresh).
 * If the group is still missing afterwards the state is `needsRelogin`.
 */
export function useOrganizerStatus(): { state: OrganizerStatusState; reload: () => void } {
  const role = useRole();
  const { refreshSession } = useAuth();
  const refreshed = useRef(false);
  const [state, setState] = useState<OrganizerStatusState>(LOADING);
  const [nonce, setNonce] = useState(0);
  const roleReload = role.reload;
  const refreshRef = useRef(refreshSession);
  refreshRef.current = refreshSession;

  useEffect(() => {
    let cancelled = false;
    if (role.status === 'loading') {
      setState(LOADING);
      return;
    }
    if (role.status === 'signedOut') {
      setState({ kind: 'error', unauthorized: true });
      return;
    }
    if (role.status === 'error') {
      setState({ kind: 'error', unauthorized: role.unauthorized });
      return;
    }
    if (role.role === 'creator') {
      setState({ kind: 'creator', justApproved: refreshed.current });
      return;
    }
    setState(LOADING);
    getMyOrganizerRequest().then(
      async (req) => {
        if (cancelled) return;
        if (req.status === 'pending') {
          setState({ kind: 'pending', createdAt: req.createdAt });
        } else if (req.status === 'rejected') {
          setState({ kind: 'rejected' });
        } else if (refreshed.current) {
          setState({ kind: 'needsRelogin' });
        } else {
          refreshed.current = true;
          try {
            await refreshRef.current();
            // Re-check the groups directly: reloading useRole alone can resolve within one
            // React batch (status unchanged), which would not re-run this effect.
            const me = await getMe();
            if (cancelled) return;
            setState(
              me.groups.includes('creator') ? { kind: 'creator', justApproved: true } : { kind: 'needsRelogin' },
            );
            roleReload();
          } catch {
            if (!cancelled) setState({ kind: 'needsRelogin' });
          }
        }
      },
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404 && err.code === 'ORGANIZER_REQUEST_NOT_FOUND') {
          setState({ kind: 'none' });
        } else {
          setState({ kind: 'error', unauthorized: err instanceof ApiError && err.status === 401 });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [role.status, role.role, role.unauthorized, roleReload, nonce]);

  const reload = useCallback(() => {
    setNonce((n) => n + 1);
    roleReload();
  }, [roleReload]);

  return { state, reload };
}
