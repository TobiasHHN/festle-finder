import { useEffect, useState } from 'react';
import { FALLBACK_CENTER, GEO_TIMEOUT_MS } from './constants';

export interface StartPosition {
  status: 'pending' | 'ready';
  center: { lat: number; lng: number };
  source: 'geo' | 'fallback';
}

const PENDING: StartPosition = { status: 'pending', center: FALLBACK_CENTER, source: 'fallback' };
const FALLBACK: StartPosition = { status: 'ready', center: FALLBACK_CENTER, source: 'fallback' };

export function useStartPosition(): StartPosition {
  const [state, setState] = useState<StartPosition>(PENDING);

  useEffect(() => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (next: StartPosition) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setState(next);
    };
    timer = setTimeout(() => finish(FALLBACK), GEO_TIMEOUT_MS);
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    if (!geo || typeof geo.getCurrentPosition !== 'function') {
      finish(FALLBACK);
    } else {
      try {
        geo.getCurrentPosition(
          (pos) =>
            finish({
              status: 'ready',
              center: { lat: pos.coords.latitude, lng: pos.coords.longitude },
              source: 'geo',
            }),
          () => finish(FALLBACK),
          { timeout: GEO_TIMEOUT_MS },
        );
      } catch {
        finish(FALLBACK);
      }
    }
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, []);

  return state;
}
