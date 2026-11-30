package event

import (
	"encoding/base64"
	"testing"
)

func TestDecodeCursorShape(t *testing.T) {
	enc := func(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }
	mk := func(pk, sk, g2pk, g2sk string) string {
		return enc(`{"PK":"` + pk + `","SK":"` + sk + `","GSI2PK":"` + g2pk + `","GSI2SK":"` + g2sk + `"}`)
	}
	cases := []struct {
		name   string
		cursor string
		ok     bool
	}{
		{"valid", mk("EVENT#e1", "META", "ORG#alice", "2026-08-01T10:00:00Z#e1"), true},
		{"pk without prefix", mk("e1", "META", "ORG#alice", "2026-08-01T10:00:00Z#e1"), false},
		{"pk other prefix", mk("USER#e1", "META", "ORG#alice", "2026-08-01T10:00:00Z#e1"), false},
		{"empty id", mk("EVENT#", "META", "ORG#alice", "2026-08-01T10:00:00Z#"), false},
		{"sk not META", mk("EVENT#e1", "OTHER", "ORG#alice", "2026-08-01T10:00:00Z#e1"), false},
		{"gsi2sk id mismatch", mk("EVENT#e1", "META", "ORG#alice", "2026-08-01T10:00:00Z#e2"), false},
		{"gsi2sk no hash", mk("EVENT#e1", "META", "ORG#alice", "2026-08-01T10:00:00Z"), false},
		{"gsi2sk empty prefix", mk("EVENT#e1", "META", "ORG#alice", "#e1"), false},
		{"wrong org", mk("EVENT#e1", "META", "ORG#bob", "2026-08-01T10:00:00Z#e1"), false},
	}
	for _, c := range cases {
		_, err := decodeCursor(c.cursor, "alice")
		if (err == nil) != c.ok {
			t.Errorf("%s: err=%v, want ok=%v", c.name, err, c.ok)
		}
	}
}
