import { act, renderHook } from '@testing-library/react-native';
import { FALLBACK_CENTER, GEO_TIMEOUT_MS } from '../constants';
import { useStartPosition } from '../useStartPosition';

let original: unknown;

function setNavigator(nav: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
}

beforeEach(() => {
  jest.useFakeTimers();
  original = (globalThis as { navigator?: unknown }).navigator;
});
afterEach(() => {
  jest.useRealTimers();
  setNavigator(original);
});

describe('useStartPosition', () => {
  it('uses the device position on success', async () => {
    setNavigator({
      geolocation: {
        getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 48.1, longitude: 11.5 } }),
      },
    });
    const { result } = await renderHook(() => useStartPosition());
    expect(result.current).toEqual({ status: 'ready', center: { lat: 48.1, lng: 11.5 }, source: 'geo' });
  });

  it('falls back when denied', async () => {
    setNavigator({
      geolocation: { getCurrentPosition: (_ok: unknown, err: (e: unknown) => void) => err({ code: 1 }) },
    });
    const { result } = await renderHook(() => useStartPosition());
    expect(result.current).toEqual({ status: 'ready', center: FALLBACK_CENTER, source: 'fallback' });
  });

  it('falls back when geolocation is missing', async () => {
    setNavigator({});
    const { result } = await renderHook(() => useStartPosition());
    expect(result.current).toEqual({ status: 'ready', center: FALLBACK_CENTER, source: 'fallback' });
  });

  it('falls back after the timeout, ignoring a late answer', async () => {
    let ok: (p: unknown) => void = () => {};
    setNavigator({ geolocation: { getCurrentPosition: (cb: (p: unknown) => void) => (ok = cb) } });
    const { result } = await renderHook(() => useStartPosition());
    expect(result.current.status).toBe('pending');
    await act(async () => {
      jest.advanceTimersByTime(GEO_TIMEOUT_MS);
    });
    expect(result.current).toEqual({ status: 'ready', center: FALLBACK_CENTER, source: 'fallback' });
    await act(async () => ok({ coords: { latitude: 1, longitude: 2 } }));
    expect(result.current.source).toBe('fallback');
  });

  it('does not update after unmount', async () => {
    let ok: (p: unknown) => void = () => {};
    setNavigator({ geolocation: { getCurrentPosition: (cb: (p: unknown) => void) => (ok = cb) } });
    const { result, unmount } = await renderHook(() => useStartPosition());
    await unmount();
    ok({ coords: { latitude: 1, longitude: 2 } });
    expect(result.current.status).toBe('pending');
  });
});
