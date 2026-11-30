package event

import (
	"encoding/base64"
	"testing"
)

const testSK = "2026-07-18T18:00:00Z#01ARZ3NDEKTSV4RRFFQ69G5FAV"

func baseSearchParams() searchParams {
	return searchParams{
		lat: 48.1, lng: 11.5, radiusKm: 25,
		from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z",
		types: []string{"club", "festival"}, city: "munich",
	}
}

func rawCursor(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }

func TestSearchCursorRoundTrip(t *testing.T) {
	h := searchHash(baseSearchParams())
	if len(h) != 16 {
		t.Fatalf("hash length = %d", len(h))
	}
	got, err := decodeSearchCursor(encodeSearchCursor(testSK, h), h)
	if err != nil || got != testSK {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestDecodeSearchCursorRejects(t *testing.T) {
	h := searchHash(baseSearchParams())
	tests := map[string]string{
		"bad base64":    "!!!not-base64!!!",
		"not json":      rawCursor("nope"),
		"json array":    rawCursor(`[]`),
		"missing h":     rawCursor(`{"k":"` + testSK + `"}`),
		"missing k":     rawCursor(`{"h":"` + h + `"}`),
		"extra key":     rawCursor(`{"k":"` + testSK + `","h":"` + h + `","x":1}`),
		"wrong keys":    rawCursor(`{"k":"` + testSK + `","x":"` + h + `"}`),
		"bad k":         encodeSearchCursor("2026-07-18#01ARZ3NDEKTSV4RRFFQ69G5FAV", h),
		"lowercase id":  encodeSearchCursor("2026-07-18T18:00:00Z#01arz3ndektsv4rrffq69g5fav", h),
		"short id":      encodeSearchCursor("2026-07-18T18:00:00Z#01ARZ3", h),
		"hash mismatch": encodeSearchCursor(testSK, "0000000000000000"),
		"empty":         "",
	}
	for name, c := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := decodeSearchCursor(c, h)
			if err == nil {
				t.Fatal("expected error")
			}
			if err.Message != "cursor: invalid" {
				t.Fatalf("message = %q", err.Message)
			}
		})
	}
}

func TestSearchHash(t *testing.T) {
	base := baseSearchParams()
	h := searchHash(base)

	defA, defB := base, base
	defA.fromExplicit, defB.fromExplicit = false, false
	defA.from, defB.from = "2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"
	if searchHash(defA) != searchHash(defB) {
		t.Error("defaulted from must not affect the hash")
	}

	expA, expB := defA, defB
	expA.fromExplicit, expB.fromExplicit = true, true
	if searchHash(expA) == searchHash(expB) {
		t.Error("explicit from must affect the hash")
	}

	for name, mod := range map[string]func(*searchParams){
		"radius": func(p *searchParams) { p.radiusKm = 10 },
		"city":   func(p *searchParams) { p.city = "berlin" },
		"types":  func(p *searchParams) { p.types = []string{"club"} },
		"lat":    func(p *searchParams) { p.lat = 49 },
		"to":     func(p *searchParams) { p.to = "" },
	} {
		p := base
		mod(&p)
		if searchHash(p) == h {
			t.Errorf("%s change must change the hash", name)
		}
	}
}
