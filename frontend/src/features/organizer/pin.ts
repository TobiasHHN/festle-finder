const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Map click -> pin: 6 decimals, lat clamped to -90..90, lng wrapped into -180..180 (Leaflet can report > 180 after panning). */
export function pinFromClick(lat: number, lng: number): { lat: number; lng: number } {
  const clampedLat = Math.min(90, Math.max(-90, lat));
  let wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180 && lng > 0) wrapped = 180;
  return { lat: round6(clampedLat) + 0, lng: round6(wrapped) + 0 };
}
