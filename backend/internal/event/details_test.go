package event

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/logging"
)

var (
	detID      = sid(1)
	detMissing = sid(2)
)

func adminCl() *auth.Claims { return &auth.Claims{Sub: "admin-1", Issuer: hIssAdmin} }

func seedDetail(t *testing.T, e *env, id, startsAt string) {
	t.Helper()
	putEvent(t, e.mem, seedEv{id: id, startsAt: startsAt, lat: cLat, lng: cLng})
}

func getAs(e *env, c *auth.Claims, path string) *httptest.ResponseRecorder {
	return e.do(c, "GET", path, nil)
}

func TestGetDetailsSameForEveryCaller(t *testing.T) { // AC-1
	e := newEnv(t)
	seedDetail(t, e, detID, "2026-08-01T18:00:00Z")
	cr := creator("alice")
	var bodies []string
	for _, c := range []*auth.Claims{nil, &cr, adminCl()} {
		rec := getAs(e, c, "/events/"+detID)
		wantStatus(t, rec, 200, "")
		bodies = append(bodies, rec.Body.String())
	}
	if bodies[0] != bodies[1] || bodies[0] != bodies[2] {
		t.Fatalf("bodies differ: %v", bodies)
	}
}

func TestGetDetailsBodyKeys(t *testing.T) { // AC-2
	e := newEnv(t)
	seedDetail(t, e, detID, "2026-08-01T18:00:00Z")
	m := decode[map[string]any](t, getAs(e, nil, "/events/"+detID))
	var got []string
	for k := range m {
		got = append(got, k)
	}
	sort.Strings(got)
	// description and endsAt are omitempty and unset in the seed.
	want := strings.Fields("address createdAt id imageKeys location menu prices startsAt title type updatedAt")
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Fatalf("keys = %v, want %v", got, want)
	}
	for _, bad := range []string{"organizerId", "status", "distanceKm", "geohash", "PK", "GSI1PK"} {
		if _, ok := m[bad]; ok {
			t.Errorf("leaked %s", bad)
		}
	}
}

func TestGetDetailsNotFound(t *testing.T) { // AC-3, AC-4
	e := newEnv(t)
	seedDetail(t, e, detID, "2026-08-01T18:00:00Z")
	adminDel := sid(3)
	ownerDel := sid(4)
	seedDetail(t, e, adminDel, "2026-08-01T18:00:00Z")
	seedDetail(t, e, ownerDel, "2026-08-01T18:00:00Z")
	wantStatus(t, e.do(adminCl(), "DELETE", "/admin/events/"+adminDel, nil), 204, "")
	cr := creator("alice")
	wantStatus(t, e.do(&cr, "DELETE", "/events/"+ownerDel, nil), 204, "")

	base := getAs(e, nil, "/events/"+detMissing)
	wantStatus(t, base, 404, "EVENT_NOT_FOUND")
	for name, id := range map[string]string{"admin soft-deleted": adminDel, "owner-deleted": ownerDel} {
		t.Run(name, func(t *testing.T) {
			rec := getAs(e, nil, "/events/"+id)
			wantStatus(t, rec, 404, "EVENT_NOT_FOUND")
			if rec.Body.String() != base.Body.String() {
				t.Fatalf("body %s differs from %s", rec.Body, base.Body)
			}
		})
	}
}

func TestGetDetailsPastEvent(t *testing.T) { // AC-5
	e := newEnv(t)
	seedDetail(t, e, detID, "2020-01-01T18:00:00Z")
	wantStatus(t, getAs(e, nil, "/events/"+detID), 200, "")
}

func TestGetDetailsInvalidID(t *testing.T) { // AC-6
	for _, id := range []string{
		"abc",
		strings.Repeat("0", 25),
		strings.Repeat("0", 27),
		"0000000000000000000000000I",
		"0000000000000000000000000L",
		"0000000000000000000000000O",
		"0000000000000000000000000U",
	} {
		t.Run(id, func(t *testing.T) {
			e := newEnv(t)
			wantStatus(t, getAs(e, nil, "/events/"+id), 400, "VALIDATION_ERROR")
			if n := e.store.count(); n != 0 {
				t.Fatalf("store calls %d", n)
			}
		})
	}
}

func TestGetDetailsLog(t *testing.T) { // AC-7
	e := newEnv(t)
	seedDetail(t, e, detID, "2026-08-01T18:00:00Z")
	var buf bytes.Buffer
	h := logging.Request(logging.NewLogger(&buf))(e.mux)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/events/"+detID, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	line := buf.String()
	if strings.Count(line, "\n") != 1 {
		t.Fatalf("want one log line: %s", line)
	}
	for _, want := range []string{`"route":"GET /events/{id}"`, `"eventId":"` + detID + `"`, `"userId":""`} {
		if !strings.Contains(line, want) {
			t.Errorf("log lacks %s: %s", want, line)
		}
	}
	if strings.Contains(line, "T "+detID) {
		t.Errorf("log contains title: %s", line)
	}
}
