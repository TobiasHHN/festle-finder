---
id: ADR-003
title: Expo map library on web: Leaflet + OSM (vs Google Maps, MapLibre)
status: proposed   # proposed | accepted | superseded
date: 2026-11-03
deciders: Philipp Storz (proposal), team to confirm
superseded-by:
---

# ADR-003 – Expo map library on web: Leaflet + OSM (vs Google Maps, MapLibre)

## Context
The Expo app (`frontend/`, `spec/CONVENTIONS.md` §4) must work as a web build first (NFR-6, `spec/GeneralSpecs.md` §5). FR-3 needs a map with event markers around the user's position or a chosen place, default radius 25 km (`spec/GeneralSpecs.md` §4). The organizer sets a pin (`location`) when creating an event. There is no geocoding (Q-5, `spec/GeneralSpecs.md` §3, §6). `react-native-maps` has no web support, so the web build needs a different library. The stack must scale to zero and add no per-hour cost (`CLAUDE.md` §2, NFR-1). The team is four students. Related: feature 005 (map and list), feature 014 (Expo app), feature 012 (load test).

## Options considered
1. **Leaflet + react-leaflet + OpenStreetMap tiles** – chosen
   - Pros: free. No API key. Lightweight and mature. Works in the browser without a native bridge.
   - Cons: raster tiles. The OSM tile usage policy (fair use, attribution, valid referrer) applies. Marker clustering needs a Leaflet plugin.
2. **Google Maps via @vis.gl/react-google-maps** – rejected
   - Pros: familiar look.
   - Cons: needs a billing account. Needs a browser-exposed API key that must be referrer-restricted and capped by a quota. Adds a cost line outside AWS.
3. **MapLibre GL** – rejected
   - Pros: vector maps.
   - Cons: heavier bundle. Needs a tile or style provider key.

## Decision
Use Leaflet with react-leaflet on web, and OpenStreetMap tiles.

- The map component is `frontend/src/features/map/Map.web.tsx` and uses react-leaflet. The Leaflet CSS is imported in this web component.
- `frontend/src/features/map/Map.tsx` is a placeholder for native. react-native-maps can be added later if native builds are made (NFR-6).
- The tile URL comes from `EXPO_PUBLIC_MAP_TILE_URL`. The default is the OSM standard tiles. The required attribution `© OpenStreetMap contributors` is shown on the map.
- Leaflet accesses `window`, so it is imported only in the `.web.tsx` file.

## Consequences
- Positive:
  - $0 map cost. No key management.
  - No map API key in the browser bundle.
  - Load tests (feature 012) hit only the API, never the tile server.
- Negative / trade-offs:
  - The OSM tile usage policy applies. This is acceptable for a student project.
  - Raster tiles and OSM-only styling.
- Follow-ups:
  - If traffic grows, switch `EXPO_PUBLIC_MAP_TILE_URL` to a tile provider. No code change is needed.
  - Add marker clustering with a Leaflet plugin if needed.
  - Team to confirm this ADR. Then set status to `accepted` and update `spec/decisions/README.md`.
