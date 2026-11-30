// Package geo provides geohash helpers for the GSI1 geo-query strategy
// (see spec/decisions/ADR-004-geo-query-strategy.md, precision 4 cells).
// It also provides CoverCells (all cells intersecting a radius bounding box,
// feature 005) and HaversineKm (exact great-circle distance for the final
// radius filter).
package geo

import (
	"math"
	"sort"
	"strings"
)

const (
	kmPerDegree = 111.32
	earthRadius = 6371.0088 // km, mean Earth radius
	// maxCoverCells stops the grid walk early for absurdly large boxes. Callers
	// reject covers above their own limit (64), so the exact set is irrelevant.
	maxCoverCells = 1000
)

const base32 = "0123456789bcdefghjkmnpqrstuvwxyz"

// Encode returns the standard base32 geohash of (lat, lng) with exactly
// precision characters. Out-of-range inputs are clamped to lat [-90, 90]
// and lng [-180, 180]. A precision < 1 returns "".
func Encode(lat, lng float64, precision int) string {
	if precision < 1 {
		return ""
	}
	lat = clamp(lat, -90, 90)
	lng = clamp(lng, -180, 180)

	latLo, latHi := -90.0, 90.0
	lngLo, lngHi := -180.0, 180.0
	var sb strings.Builder
	sb.Grow(precision)
	evenBit := true // longitude first
	bit, idx := 0, 0
	for sb.Len() < precision {
		if evenBit {
			mid := (lngLo + lngHi) / 2
			if lng >= mid {
				idx = idx<<1 | 1
				lngLo = mid
			} else {
				idx <<= 1
				lngHi = mid
			}
		} else {
			mid := (latLo + latHi) / 2
			if lat >= mid {
				idx = idx<<1 | 1
				latLo = mid
			} else {
				idx <<= 1
				latHi = mid
			}
		}
		evenBit = !evenBit
		bit++
		if bit == 5 {
			sb.WriteByte(base32[idx])
			bit, idx = 0, 0
		}
	}
	return sb.String()
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// CoverCells returns the sorted, de-duplicated geohash cells of the given
// precision that intersect the bounding box of the circle (lat, lng, radiusKm).
// The box is lat +- r/111.32 and lng +- r/(111.32*cos(lat)); a box crossing
// the antimeridian is split into two longitude ranges. Near the poles or for
// huge radii the box spans many cells; the walk stops after maxCoverCells, so
// callers must treat a result larger than their own fan-out limit as "too big".
func CoverCells(lat, lng, radiusKm float64, precision int) []string {
	if precision < 1 || radiusKm < 0 {
		return nil
	}
	lat = clamp(lat, -90, 90)
	lng = clamp(lng, -180, 180)

	totalBits := 5 * precision
	latBits := totalBits / 2
	lngBits := totalBits - latBits
	nLat := math.Ldexp(1, latBits)
	nLng := math.Ldexp(1, lngBits)
	latSize := 180 / nLat
	lngSize := 360 / nLng

	dLat := radiusKm / kmPerDegree
	latMin := clamp(lat-dLat, -90, 90)
	latMax := clamp(lat+dLat, -90, 90)

	type lngRange struct{ lo, hi float64 }
	var ranges []lngRange
	cosLat := math.Cos(lat * math.Pi / 180)
	dLng := 180.0
	if cosLat > 1e-9 {
		dLng = radiusKm / (kmPerDegree * cosLat)
	}
	switch lo, hi := lng-dLng, lng+dLng; {
	case dLng >= 180:
		ranges = []lngRange{{-180, 180}}
	case lo < -180:
		ranges = []lngRange{{lo + 360, 180}, {-180, hi}}
	case hi > 180:
		ranges = []lngRange{{lo, 180}, {-180, hi - 360}}
	default:
		ranges = []lngRange{{lo, hi}}
	}

	idx := func(v, origin, size, n float64) int {
		i := math.Floor((v - origin) / size)
		return int(clamp(i, 0, n-1))
	}
	row0, row1 := idx(latMin, -90, latSize, nLat), idx(latMax, -90, latSize, nLat)

	set := make(map[string]struct{})
walk:
	for _, r := range ranges {
		c0, c1 := idx(r.lo, -180, lngSize, nLng), idx(r.hi, -180, lngSize, nLng)
		for row := row0; row <= row1; row++ {
			cLat := -90 + (float64(row)+0.5)*latSize
			for col := c0; col <= c1; col++ {
				cLng := -180 + (float64(col)+0.5)*lngSize
				set[Encode(cLat, cLng, precision)] = struct{}{}
				if len(set) >= maxCoverCells {
					break walk
				}
			}
		}
	}
	out := make([]string, 0, len(set))
	for c := range set {
		out = append(out, c)
	}
	sort.Strings(out)
	return out
}

// HaversineKm returns the great-circle distance in kilometres between two
// points given in degrees (earth radius 6371.0088 km).
func HaversineKm(lat1, lng1, lat2, lng2 float64) float64 {
	const rad = math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLng := (lng2 - lng1) * rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadius * math.Asin(math.Min(1, math.Sqrt(a)))
}
