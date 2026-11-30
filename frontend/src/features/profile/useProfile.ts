import { useCallback, useEffect, useRef, useState } from 'react';

import { createProfile, getMyProfile } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { Profile, ProfileInput } from '../../api/types';

export type ProfileState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; profile: Profile }
  | { status: 'error'; unauthorized: boolean };

export type UseProfile = {
  state: ProfileState;
  create: (input: ProfileInput) => Promise<void>;
  reload: () => void;
};

export function useProfile(): UseProfile {
  const [state, setState] = useState<ProfileState>({ status: 'loading' });
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setState({ status: 'loading' });
    getMyProfile().then(
      (profile) => {
        if (id === reqId.current) setState({ status: 'ready', profile });
      },
      (err: unknown) => {
        if (id !== reqId.current) return;
        if (err instanceof ApiError && err.status === 404) setState({ status: 'missing' });
        else setState({ status: 'error', unauthorized: err instanceof ApiError && err.status === 401 });
      },
    );
  }, []);

  useEffect(() => {
    load();
    return () => {
      reqId.current++;
    };
  }, [load]);

  const create = useCallback(async (input: ProfileInput) => {
    const profile = await createProfile(input);
    reqId.current++;
    setState({ status: 'ready', profile });
  }, []);

  return { state, create, reload: load };
}
