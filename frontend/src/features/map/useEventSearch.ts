import { useCallback, useEffect, useRef, useState } from 'react';
import { searchEvents } from '../../api/client';
import type { EventSearchParams, EventType, PublicEvent } from '../../api/types';
import { DEFAULT_RADIUS } from './constants';
import { presetRange, type DatePreset } from './dateRange';

export const CITY_DEBOUNCE_MS = 400;

export interface LatLng {
  lat: number;
  lng: number;
}
export interface SearchRange {
  preset: DatePreset | 'custom';
  from: string;
  to?: string;
}
export type SearchStatus = 'idle' | 'loading' | 'loadingMore' | 'ready' | 'error';

export interface EventSearchState {
  center: LatLng | null;
  radiusKm: number;
  range: SearchRange;
  types: EventType[];
  city: string;
  items: PublicEvent[];
  nextCursor: string | null;
  status: SearchStatus;
  error?: string;
}

export interface EventSearchActions {
  setCenter: (c: LatLng) => void;
  setRadius: (km: number) => void;
  setPreset: (preset: DatePreset) => void;
  setCustomRange: (from: string, to?: string) => void;
  toggleType: (t: EventType) => void;
  setCity: (text: string) => void;
  loadMore: () => void;
  retry: () => void;
}

function initialRange(): SearchRange {
  return { preset: 'upcoming', ...presetRange('upcoming', new Date()) };
}

export function useEventSearch(initialCenter: LatLng | null): EventSearchState & EventSearchActions {
  const [center, setCenterState] = useState<LatLng | null>(null);
  const [radiusKm, setRadiusKm] = useState(DEFAULT_RADIUS);
  const [range, setRange] = useState<SearchRange>(initialRange);
  const [types, setTypes] = useState<EventType[]>([]);
  const [city, setCityState] = useState('');
  const [appliedCity, setAppliedCity] = useState('');
  const [items, setItems] = useState<PublicEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [error, setError] = useState<string | undefined>(undefined);

  const reqId = useRef(0);
  const mounted = useRef(true);
  const last = useRef<{ params: EventSearchParams; append: boolean } | null>(null);
  const live = useRef({ nextCursor, status, items });
  live.current = { nextCursor, status, items };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      reqId.current += 1;
    };
  }, []);

  const run = useCallback((params: EventSearchParams, append: boolean) => {
    last.current = { params, append };
    const id = ++reqId.current;
    setStatus(append ? 'loadingMore' : 'loading');
    setError(undefined);
    if (!append) {
      setItems([]);
      setNextCursor(null);
    }
    searchEvents(params).then(
      (page) => {
        if (!mounted.current || id !== reqId.current) return;
        setItems((prev) => (append ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor ?? null);
        setStatus('ready');
      },
      (e: unknown) => {
        if (!mounted.current || id !== reqId.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setStatus('error');
      },
    );
  }, []);

  // First non-null initial center becomes the search center.
  useEffect(() => {
    if (initialCenter) setCenterState((c) => c ?? initialCenter);
  }, [initialCenter]);

  // Debounce the city text.
  useEffect(() => {
    const trimmed = city.trim();
    const t = setTimeout(() => setAppliedCity(trimmed), CITY_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [city]);

  // Any center/filter change -> page 1.
  useEffect(() => {
    if (!center) return;
    const params: EventSearchParams = {
      lat: center.lat,
      lng: center.lng,
      radiusKm,
      from: range.from,
    };
    if (range.to) params.to = range.to;
    if (types.length > 0) params.types = types;
    if (appliedCity) params.city = appliedCity;
    run(params, false);
  }, [center, radiusKm, range, types, appliedCity, run]);

  const setCenter = useCallback((c: LatLng) => setCenterState({ lat: c.lat, lng: c.lng }), []);
  const setRadius = useCallback((km: number) => setRadiusKm(km), []);
  const setPreset = useCallback(
    (preset: DatePreset) => setRange({ preset, ...presetRange(preset, new Date()) }),
    [],
  );
  const setCustomRange = useCallback(
    (from: string, to?: string) => setRange(to ? { preset: 'custom', from, to } : { preset: 'custom', from }),
    [],
  );
  const toggleType = useCallback(
    (t: EventType) => setTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t])),
    [],
  );
  const setCity = useCallback((text: string) => setCityState(text), []);

  const loadMore = useCallback(() => {
    const { nextCursor: cursor, status: st } = live.current;
    const base = last.current;
    if (!cursor || !base || st === 'loading' || st === 'loadingMore') return;
    run({ ...base.params, cursor }, true);
  }, [run]);

  const retry = useCallback(() => {
    const base = last.current;
    if (!base || live.current.status !== 'error') return;
    run(base.params, base.append);
  }, [run]);

  return {
    center,
    radiusKm,
    range,
    types,
    city,
    items,
    nextCursor,
    status,
    error,
    setCenter,
    setRadius,
    setPreset,
    setCustomRange,
    toggleType,
    setCity,
    loadMore,
    retry,
  };
}
