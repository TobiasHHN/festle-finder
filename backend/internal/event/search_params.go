package event

import (
	"fmt"
	"math"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"partyfinder/backend/internal/platform/apierr"
)

const (
	defaultRadiusKm = 25.0
	maxRadiusKm     = 50.0
	maxCityLen      = 100
)

// searchParams are the validated and normalized query parameters of GET /events.
type searchParams struct {
	lat, lng, radiusKm float64
	from, to           string   // TimeLayout (UTC); to == "" means open end
	fromExplicit       bool     // from was given by the client
	types              []string // sorted, deduplicated; empty means all
	city               string   // trimmed, lowercased; empty means any
	limit              int
	cursor             string // raw, validated elsewhere
}

func parseFloat(name, s string, required bool) (float64, bool, *apierr.Error) {
	if strings.TrimSpace(s) == "" {
		if required {
			return 0, false, apierr.Validation(name + ": is required")
		}
		return 0, false, nil
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0, false, apierr.Validation(name + ": must be a number")
	}
	return f, true, nil
}

func parseSearchTime(name, s string) (string, *apierr.Error) {
	t, err := time.Parse(time.RFC3339, strings.TrimSpace(s))
	if err != nil {
		return "", apierr.Validation(name + ": must be RFC 3339, e.g. 2026-07-18T18:00:00Z")
	}
	return t.UTC().Format(TimeLayout), nil
}

// parseSearchParams validates q in the order of the API contract; the first
// invalid parameter wins.
func parseSearchParams(q url.Values, now time.Time) (searchParams, *apierr.Error) {
	var p searchParams

	lat, _, e := parseFloat("lat", q.Get("lat"), true)
	if e != nil {
		return p, e
	}
	if lat < -90 || lat > 90 {
		return p, apierr.Validation("lat: must be between -90 and 90")
	}
	lng, _, e := parseFloat("lng", q.Get("lng"), true)
	if e != nil {
		return p, e
	}
	if lng < -180 || lng > 180 {
		return p, apierr.Validation("lng: must be between -180 and 180")
	}
	p.lat, p.lng = lat, lng

	p.radiusKm = defaultRadiusKm
	if r, ok, e := parseFloat("radiusKm", q.Get("radiusKm"), false); e != nil {
		return p, e
	} else if ok {
		if r <= 0 || r > maxRadiusKm {
			return p, apierr.Validation("radiusKm: must be between 0 and 50")
		}
		p.radiusKm = r
	}

	if s := q.Get("from"); strings.TrimSpace(s) != "" {
		v, e := parseSearchTime("from", s)
		if e != nil {
			return p, e
		}
		p.from, p.fromExplicit = v, true
	} else {
		p.from = now.UTC().Format(TimeLayout)
	}
	if s := q.Get("to"); strings.TrimSpace(s) != "" {
		v, e := parseSearchTime("to", s)
		if e != nil {
			return p, e
		}
		p.to = v
	}
	if p.to != "" && p.from > p.to {
		return p, apierr.Validation("from: must not be after to")
	}

	if s := q.Get("type"); s != "" {
		seen := map[string]bool{}
		for _, part := range strings.Split(s, ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			valid := false
			for _, t := range Types {
				if t == part {
					valid = true
					break
				}
			}
			if !valid {
				return p, apierr.Validation(fmt.Sprintf("type: unknown value %q", part))
			}
			if !seen[part] {
				seen[part] = true
				p.types = append(p.types, part)
			}
		}
		sort.Strings(p.types)
	}

	city := strings.TrimSpace(q.Get("city"))
	if utf8.RuneCountInString(city) > maxCityLen {
		return p, apierr.Validation(fmt.Sprintf("city: must be at most %d characters", maxCityLen))
	}
	p.city = strings.ToLower(city)

	p.limit = defaultLimit
	if s := strings.TrimSpace(q.Get("limit")); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > maxLimit {
			return p, apierr.Validation(fmt.Sprintf("limit: must be an integer between 1 and %d", maxLimit))
		}
		p.limit = n
	}

	p.cursor = q.Get("cursor")
	return p, nil
}
