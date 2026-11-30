package event

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"partyfinder/backend/internal/platform/apierr"
)

// searchCursorKeyRE matches the sort key of a search page: StartsAt#ULID.
var searchCursorKeyRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z#[0-9A-HJKMNP-TV-Z]{26}$`)

type searchCursorPayload struct {
	K string `json:"k"`
	H string `json:"h"`
}

// searchHash binds a cursor to the normalized search parameters. A defaulted
// from is not part of the hash, so "now" moving on does not invalidate it.
func searchHash(p searchParams) string {
	f := func(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }
	from := ""
	if p.fromExplicit {
		from = p.from
	}
	s := strings.Join([]string{
		f(p.lat), f(p.lng), f(p.radiusKm), from, p.to,
		strings.Join(p.types, ","), p.city,
	}, "|")
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])[:16]
}

func encodeSearchCursor(lastSK, hash string) string {
	b, _ := json.Marshal(searchCursorPayload{K: lastSK, H: hash})
	return base64.RawURLEncoding.EncodeToString(b)
}

// decodeSearchCursor returns the last sort key, or a validation error if the
// cursor is malformed or was issued for different search parameters.
func decodeSearchCursor(cursor, hash string) (string, *apierr.Error) {
	bad := apierr.Validation("cursor: invalid")
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return "", bad
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil || len(m) != 2 {
		return "", bad
	}
	var p searchCursorPayload
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return "", bad
	}
	if _, ok := m["k"]; !ok {
		return "", bad
	}
	if _, ok := m["h"]; !ok {
		return "", bad
	}
	if !searchCursorKeyRE.MatchString(p.K) || p.H != hash {
		return "", bad
	}
	return p.K, nil
}
