import { useCallback, useEffect, useRef, useState } from 'react';

import { getMe } from '../../api/client';
import { ApiError } from '../../api/errors';
import { useAuth } from './AuthProvider';

export type RoleStatus = 'loading' | 'ready' | 'signedOut' | 'error';
export type Role = 'viewer' | 'creator';

export type UseRole = {
  status: RoleStatus;
  role: Role | null;
  unauthorized: boolean;
  reload: () => void;
};

type State = { status: RoleStatus; role: Role | null; unauthorized: boolean };

const LOADING: State = { status: 'loading', role: null, unauthorized: false };

/** Role comes from GET /me (API groups), never from decoding the token. */
export function useRole(): UseRole {
  const { user } = useAuth();
  const signedIn = user.status === 'signedIn';
  const [state, setState] = useState<State>(LOADING);
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    if (!signedIn) {
      setState({ status: 'signedOut', role: null, unauthorized: false });
      return;
    }
    setState(LOADING);
    getMe().then(
      (me) => {
        if (id !== reqId.current) return;
        const role: Role = me.groups.includes('creator') ? 'creator' : 'viewer';
        setState({ status: 'ready', role, unauthorized: false });
      },
      (err: unknown) => {
        if (id !== reqId.current) return;
        setState({
          status: 'error',
          role: null,
          unauthorized: err instanceof ApiError && err.status === 401,
        });
      },
    );
  }, [signedIn]);

  useEffect(() => {
    load();
    return () => {
      reqId.current++;
    };
  }, [load]);

  return { ...state, reload: load };
}
