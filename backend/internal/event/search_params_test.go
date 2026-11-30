package event

import (
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"
)

var searchNow = time.Date(2026, 11, 27, 12, 30, 0, 0, time.UTC)

func TestParseSearchParamsDefaults(t *testing.T) {
	p, err := parseSearchParams(url.Values{"lat": {"47.66"}, "lng": {"9.17"}}, searchNow)
	if err != nil {
		t.Fatal(err)
	}
	want := searchParams{lat: 47.66, lng: 9.17, radiusKm: 25, from: "2026-11-27T12:30:00Z", limit: 20}
	if !reflect.DeepEqual(p, want) {
		t.Fatalf("got %+v want %+v", p, want)
	}
}

func TestParseSearchParamsInvalid(t *testing.T) {
	base := func(kv ...string) url.Values {
		v := url.Values{"lat": {"47.66"}, "lng": {"9.17"}}
		for i := 0; i < len(kv); i += 2 {
			if kv[i+1] == "-" {
				v.Del(kv[i])
			} else {
				v.Set(kv[i], kv[i+1])
			}
		}
		return v
	}
	cases := []struct {
		name  string
		q     url.Values
		param string
	}{
		{"lat missing", base("lat", "-"), "lat"},
		{"lat text", base("lat", "abc"), "lat"},
		{"lat NaN", base("lat", "NaN"), "lat"},
		{"lat Inf", base("lat", "Inf"), "lat"},
		{"lat high", base("lat", "90.1"), "lat"},
		{"lat low", base("lat", "-90.1"), "lat"},
		{"lng missing", base("lng", "-"), "lng"},
		{"lng text", base("lng", "x"), "lng"},
		{"lng high", base("lng", "180.5"), "lng"},
		{"lng low", base("lng", "-181"), "lng"},
		{"radius text", base("radiusKm", "far"), "radiusKm"},
		{"radius zero", base("radiusKm", "0"), "radiusKm"},
		{"radius negative", base("radiusKm", "-5"), "radiusKm"},
		{"radius too big", base("radiusKm", "50.1"), "radiusKm"},
		{"radius NaN", base("radiusKm", "NaN"), "radiusKm"},
		{"from bad", base("from", "yesterday"), "from"},
		{"to bad", base("to", "2027-01-01"), "to"},
		{"from after to", base("from", "2027-01-02T00:00:00Z", "to", "2027-01-01T00:00:00Z"), "from"},
		{"type unknown", base("type", "club,rave"), "type"},
		{"city too long", base("city", strings.Repeat("a", 101)), "city"},
		{"limit zero", base("limit", "0"), "limit"},
		{"limit big", base("limit", "101"), "limit"},
		{"limit text", base("limit", "ten"), "limit"},
		{"first wins", base("lat", "x", "limit", "0"), "lat"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := parseSearchParams(c.q, searchNow)
			if err == nil {
				t.Fatal("expected error")
			}
			if err.Status != 400 || !strings.HasPrefix(err.Message, c.param+":") {
				t.Fatalf("got %d %q, want 400 for %s", err.Status, err.Message, c.param)
			}
		})
	}
}

func TestParseSearchParamsNormalization(t *testing.T) {
	q := url.Values{
		"lat": {"47.66"}, "lng": {"9.17"}, "radiusKm": {"50"}, "limit": {"100"},
		"from":   {"2027-01-01T10:00:00+01:00"},
		"to":     {"2027-01-02T10:00:00Z"},
		"type":   {"club, party,club,,"},
		"city":   {" Konstanz "},
		"cursor": {"abc"},
	}
	p, err := parseSearchParams(q, searchNow)
	if err != nil {
		t.Fatal(err)
	}
	if p.from != "2027-01-01T09:00:00Z" || !p.fromExplicit {
		t.Errorf("from = %q explicit=%v", p.from, p.fromExplicit)
	}
	if p.to != "2027-01-02T10:00:00Z" {
		t.Errorf("to = %q", p.to)
	}
	if !reflect.DeepEqual(p.types, []string{"club", "party"}) {
		t.Errorf("types = %v", p.types)
	}
	if p.city != "konstanz" || p.radiusKm != 50 || p.limit != 100 || p.cursor != "abc" {
		t.Errorf("got %+v", p)
	}
}
