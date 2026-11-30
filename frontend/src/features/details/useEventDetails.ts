import { useCallback, useEffect, useRef, useState } from 'react';
import { getEvent } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { EventDetails } from '../../api/types';

export type EventDetailsState =
  | { status: 'loading' }
  | { status: 'ready'; event: EventDetails }
  | { status: 'notFound' }
  | { status: 'error'; message: string };

const LOADING: EventDetailsState = { status: 'loading' };

export function useEventDetails(id: string): EventDetailsState & { retry: () => void } {
  const [result, setResult] = useState<{ id: string; state: EventDetailsState }>({ id, state: LOADING });
  const reqId = useRef(0);
  const idRef = useRef(id);
  idRef.current = id;

  const load = useCallback((eventId: string) => {
    const req = ++reqId.current;
    setResult({ id: eventId, state: LOADING });
    getEvent(eventId).then(
      (event) => {
        if (req !== reqId.current) return;
        setResult({ id: eventId, state: { status: 'ready', event } });
      },
      (e: unknown) => {
        if (req !== reqId.current) return;
        const state: EventDetailsState =
          e instanceof ApiError && (e.status === 404 || e.status === 400)
            ? { status: 'notFound' }
            : { status: 'error', message: e instanceof Error ? e.message : String(e) };
        setResult({ id: eventId, state });
      },
    );
  }, []);

  useEffect(() => {
    load(id);
    return () => {
      reqId.current += 1;
    };
  }, [id, load]);

  const retry = useCallback(() => load(idRef.current), [load]);

  // While the id has just changed and the effect has not run yet, report loading.
  const state = result.id === id ? result.state : LOADING;
  return { ...state, retry };
}
