package event

import (
	"encoding/json"
	"reflect"
	"sort"
	"testing"
)

var detailsKeys = []string{
	"id", "title", "type", "startsAt", "address", "location",
	"prices", "menu", "imageKeys", "createdAt", "updatedAt",
}

func jsonKeys(t *testing.T, v any) (map[string]json.RawMessage, []string) {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]json.RawMessage{}
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return m, keys
}

func sorted(in ...string) []string {
	out := append([]string(nil), in...)
	sort.Strings(out)
	return out
}

func fullEvent() Event {
	return Event{
		ID: "e1", OrganizerID: "org", Status: "active", Title: "T",
		Description: "D", Type: "party", StartsAt: "2026-01-01T10:00:00Z",
		EndsAt:    "2026-01-01T12:00:00Z",
		CreatedAt: "c", UpdatedAt: "u", DeletedAt: "x", DeletedBy: "admin",
	}
}

// AC-2: details expose exactly the public key set.
func TestToPublicDetailsKeySet(t *testing.T) {
	_, keys := jsonKeys(t, toPublicDetails(fullEvent()))
	want := sorted(append(detailsKeys, "description", "endsAt")...)
	if !reflect.DeepEqual(keys, want) {
		t.Fatalf("keys = %v, want %v", keys, want)
	}
}

func TestToPublicDetailsEmptyAndOmitted(t *testing.T) {
	e := fullEvent()
	e.Description, e.EndsAt = "", ""
	m, keys := jsonKeys(t, toPublicDetails(e))
	if !reflect.DeepEqual(keys, sorted(detailsKeys...)) {
		t.Fatalf("keys = %v, want %v", keys, sorted(detailsKeys...))
	}
	for _, k := range []string{"prices", "menu", "imageKeys"} {
		if string(m[k]) != "[]" {
			t.Errorf("%s = %s, want []", k, m[k])
		}
	}
}

func TestToPublicKeySetPlusDistance(t *testing.T) {
	p := toPublic(fullEvent(), 1.26)
	if p.DistanceKm != 1.3 {
		t.Errorf("distanceKm = %v, want 1.3", p.DistanceKm)
	}
	_, keys := jsonKeys(t, p)
	want := sorted(append(detailsKeys, "description", "endsAt", "distanceKm")...)
	if !reflect.DeepEqual(keys, want) {
		t.Fatalf("keys = %v, want %v", keys, want)
	}
}
