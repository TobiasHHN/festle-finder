import type { PublicEvent } from '../../api/types';

export type LatLng = { lat: number; lng: number };

export interface MapProps {
  center: LatLng;
  radiusKm: number;
  events: PublicEvent[];
  /** Called with the current map center when the user presses "Hier suchen". */
  onSearchHere: (center: LatLng) => void;
}
