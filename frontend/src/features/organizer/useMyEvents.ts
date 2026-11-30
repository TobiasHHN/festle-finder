import { useCallback, useEffect, useRef, useState } from 'react';

import { listMyEvents } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { OrganizerEvent } from '../../api/types';

export type MyEventsState =
  | { status: 'loading' }
  | { status: 'error'; unauthorized: boolean }
  | { status: 'ready'; events: OrganizerEvent[]; nextCursor: string | null };

const PAGE = 20;

export function useMyEvents() {
  const [state, setState] = useState<MyEventsState>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const alive = useRef(true);

  const load = useCallback(() => {
    setState({ status: 'loading' });
    listMyEvents({ limit: PAGE }).then(
      (page) => {
        if (alive.current) setState({ status: 'ready', events: page.items, nextCursor: page.nextCursor });
      },
      (e: unknown) => {
        if (alive.current) setState({ status: 'error', unauthorized: e instanceof ApiError && e.status === 401 });
      },
    );
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const loadMore = useCallback(async () => {
    if (state.status !== 'ready' || !state.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await listMyEvents({ limit: PAGE, cursor: state.nextCursor });
      if (alive.current) {
        setState((s) =>
          s.status === 'ready' ? { status: 'ready', events: [...s.events, ...page.items], nextCursor: page.nextCursor } : s,
        );
      }
    } catch (e) {
      if (alive.current) {
        if (e instanceof ApiError && e.status === 401) setState({ status: 'error', unauthorized: true });
        else setMoreFailed(true);
      }
    } finally {
      if (alive.current) setLoadingMore(false);
    }
  }, [state, loadingMore]);

  const remove = useCallback((id: string) => {
    setState((s) => (s.status === 'ready' ? { ...s, events: s.events.filter((e) => e.id !== id) } : s));
  }, []);

  return { state, loadingMore, moreFailed, loadMore, remove, reload: load };
}
