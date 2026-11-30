import { useCallback, useEffect, useRef, useState } from 'react';

import { listOrganizerRequests } from '../../api/client';
import type { OrganizerRequest, OrganizerRequestStatus } from '../../api/types';
import { isUnauthorized } from '../../ui/errors';

export type RequestsState =
  | { status: 'loading' }
  | { status: 'ready'; items: OrganizerRequest[]; nextCursor?: string | null }
  | { status: 'error'; unauthorized: boolean };

const PAGE_SIZE = 20;

export function useOrganizerRequests(status: OrganizerRequestStatus) {
  const [state, setState] = useState<RequestsState>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  // Incremented on every (re)load so stale responses are ignored.
  const generation = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  const load = useCallback(() => {
    const gen = ++generation.current;
    setState({ status: 'loading' });
    setLoadingMore(false);
    setLoadMoreFailed(false);
    listOrganizerRequests({ status, limit: PAGE_SIZE })
      .then((page) => {
        if (gen !== generation.current) return;
        setState({ status: 'ready', items: page.items, nextCursor: page.nextCursor });
      })
      .catch((e: unknown) => {
        if (gen !== generation.current) return;
        setState({ status: 'error', unauthorized: isUnauthorized(e) });
      });
  }, [status]);

  useEffect(() => {
    load();
    return () => {
      generation.current++;
    };
  }, [load]);

  const loadMore = useCallback(() => {
    const cur = stateRef.current;
    if (cur.status !== 'ready' || !cur.nextCursor || loadingMore) return;
    const gen = generation.current;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    listOrganizerRequests({ status, limit: PAGE_SIZE, cursor: cur.nextCursor })
      .then((page) => {
        if (gen !== generation.current) return;
        setState((s) =>
          s.status === 'ready' ? { status: 'ready', items: [...s.items, ...page.items], nextCursor: page.nextCursor } : s,
        );
        setLoadingMore(false);
      })
      .catch((e: unknown) => {
        if (gen !== generation.current) return;
        if (isUnauthorized(e)) setState({ status: 'error', unauthorized: true });
        else setLoadMoreFailed(true);
        setLoadingMore(false);
      });
  }, [status, loadingMore]);

  const removeItem = useCallback((userId: string) => {
    setState((s) => (s.status === 'ready' ? { ...s, items: s.items.filter((r) => r.userId !== userId) } : s));
  }, []);

  const replaceItem = useCallback((req: OrganizerRequest) => {
    setState((s) =>
      s.status === 'ready' ? { ...s, items: s.items.map((r) => (r.userId === req.userId ? req : r)) } : s,
    );
  }, []);

  return { state, loadMore, loadingMore, loadMoreFailed, removeItem, replaceItem, reload: load };
}
