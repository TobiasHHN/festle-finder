import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getHealth } from '../../api/client';

export type HealthState = { kind: 'loading' } | { kind: 'ok' } | { kind: 'error'; code: string };

export function useHealth(): { state: HealthState; retry: () => void } {
  const [state, setState] = useState<HealthState>({ kind: 'loading' });
  const mounted = useRef(true);
  const runId = useRef(0);

  const run = useCallback(() => {
    const id = ++runId.current;
    setState({ kind: 'loading' });
    getHealth().then(
      () => {
        if (mounted.current && id === runId.current) setState({ kind: 'ok' });
      },
      (e: unknown) => {
        if (mounted.current && id === runId.current) {
          setState({ kind: 'error', code: e instanceof ApiError ? e.code : 'UNKNOWN' });
        }
      },
    );
  }, []);

  useEffect(() => {
    mounted.current = true;
    run();
    return () => {
      mounted.current = false;
    };
  }, [run]);

  return { state, retry: run };
}
