package event

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/logging"
)

const sBase = "/events?lat=47.6603&lng=9.1758&radiusKm=25"

func seedSearch(t *testing.T, e *env, n int) {
	t.Helper()
	for i := 1; i <= n; i++ {
		putAt(t, e.mem, sid(i), "2026-08-0"+string(rune('0'+i))+"T18:00:00Z", float64(i))
	}
}

func get(e *env, path string, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("GET", path, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, req)
	return rec
}

func TestSearchHandlerPublicNoAuth(t *testing.T) { // AC-1
	e := newEnv(t)
	seedSearch(t, e, 3)
	c := creator("alice")
	withClaims := auth.WithClaims(httptest.NewRequest("GET", sBase, nil), c).Header.Get(auth.HeaderName)
	var bodies []string
	for _, h := range []map[string]string{nil, {auth.HeaderName: withClaims}, {auth.HeaderName: "garbage{"}} {
		rec := get(e, sBase, h)
		wantStatus(t, rec, 200, "")
		bodies = append(bodies, rec.Body.String())
	}
	if bodies[0] != bodies[1] || bodies[0] != bodies[2] {
		t.Fatalf("bodies differ:\n%v", bodies)
	}
	if got := decode[searchResponse](t, get(e, sBase, nil)); len(got.Items) != 3 {
		t.Fatalf("items %d", len(got.Items))
	}
}

func TestSearchHandlerPublicFieldsOnly(t *testing.T) { // AC-8
	e := newEnv(t)
	seedSearch(t, e, 2)
	allowed := map[string]bool{}
	for _, k := range strings.Fields("id title description type startsAt endsAt address location prices menu imageKeys distanceKm createdAt updatedAt") {
		allowed[k] = true
	}
	res := decode[struct {
		Items []map[string]any `json:"items"`
	}](t, get(e, sBase, nil))
	if len(res.Items) != 2 {
		t.Fatalf("items %d", len(res.Items))
	}
	for _, it := range res.Items {
		if _, ok := it["distanceKm"]; !ok {
			t.Error("distanceKm missing")
		}
		for k := range it {
			if !allowed[k] {
				t.Errorf("unexpected key %q", k)
			}
		}
		for _, k := range []string{"organizerId", "status", "PK", "SK", "GSI1PK", "GSI1SK", "GSI2PK", "GSI2SK", "deletedAt"} {
			if _, ok := it[k]; ok {
				t.Errorf("leaked %q", k)
			}
		}
	}
	rec := get(e, sBase+"&type=concert", nil)
	wantStatus(t, rec, 200, "")
	if !strings.Contains(rec.Body.String(), `"items":[]`) {
		t.Fatalf("empty result body %s", rec.Body.String())
	}
}

func TestSearchHandlerPaging(t *testing.T) { // AC-11
	e := newEnv(t)
	seedSearch(t, e, 5)
	var seen []string
	path := sBase + "&limit=2"
	var first string
	for i := 0; i < 10; i++ {
		rec := get(e, path, nil)
		wantStatus(t, rec, 200, "")
		res := decode[searchResponse](t, rec)
		for _, it := range res.Items {
			seen = append(seen, it.ID)
		}
		if res.NextCursor == nil {
			break
		}
		if first == "" {
			first = *res.NextCursor
		}
		path = sBase + "&limit=2&cursor=" + url.QueryEscape(*res.NextCursor)
	}
	if len(seen) != 5 {
		t.Fatalf("seen %v", seen)
	}
	for i, id := range seen {
		if id != sid(i+1) {
			t.Fatalf("order/dup: %v", seen)
		}
	}
	for _, extra := range []string{"&city=Konstanz", "&radiusKm=20"} {
		p := strings.Replace(sBase, "&radiusKm=25", "", 1) + "&limit=2&cursor=" + url.QueryEscape(first)
		if strings.HasPrefix(extra, "&radiusKm") {
			p += "&radiusKm=20"
		} else {
			p += "&radiusKm=25" + extra
		}
		rec := get(e, p, nil)
		wantStatus(t, rec, 400, "VALIDATION_ERROR")
		if !strings.Contains(rec.Body.String(), "cursor: invalid") {
			t.Fatalf("body %s", rec.Body.String())
		}
	}
}

func TestSearchHandlerInvalid(t *testing.T) { // AC-12
	long := strings.Repeat("a", 101)
	cases := []struct{ name, q, param string }{
		{"missing lat", "lng=9&radiusKm=5", "lat"},
		{"lat abc", "lat=abc&lng=9", "lat"},
		{"lat 91", "lat=91&lng=9", "lat"},
		{"lng 181", "lat=47&lng=181", "lng"},
		{"radius 0", "lat=47&lng=9&radiusKm=0", "radiusKm"},
		{"radius 51", "lat=47&lng=9&radiusKm=51", "radiusKm"},
		{"from bad", "lat=47&lng=9&from=yesterday", "from"},
		{"to before from", "lat=47&lng=9&from=2026-09-01T00:00:00Z&to=2026-08-01T00:00:00Z", "from"},
		{"type rave", "lat=47&lng=9&type=rave", "type"},
		{"city long", "lat=47&lng=9&city=" + long, "city"},
		{"limit 0", "lat=47&lng=9&limit=0", "limit"},
		{"limit 101", "lat=47&lng=9&limit=101", "limit"},
		{"cursor bad", "lat=47&lng=9&cursor=%25%25%25", "cursor"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			rec := get(e, "/events?"+tc.q, nil)
			wantStatus(t, rec, 400, "VALIDATION_ERROR")
			msg := decode[struct {
				Error struct{ Message string }
			}](t, rec).Error.Message
			if !strings.HasPrefix(msg, tc.param) {
				t.Fatalf("message %q, want prefix %q", msg, tc.param)
			}
			if n := e.store.count(); n != 0 {
				t.Fatalf("store calls %d", n)
			}
		})
	}
}

func TestSearchHandlerReadOnlyAndLog(t *testing.T) { // AC-14
	e := newEnv(t)
	seedSearch(t, e, 2)
	var buf bytes.Buffer
	h := logging.Request(logging.NewLogger(&buf))(e.mux)
	req := httptest.NewRequest("GET", sBase+"&city=Konstanz", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	if e.store.count() == 0 {
		t.Fatal("no store calls")
	}
	for _, c := range e.store.calls {
		if c != "Query" {
			t.Fatalf("unexpected store call %s", c)
		}
	}
	line := buf.String()
	if strings.Count(line, "\n") != 1 {
		t.Fatalf("want one log line: %s", line)
	}
	for _, want := range []string{`"route":"GET /events"`, `"userId":""`, `"resultCount":"2"`} {
		if !strings.Contains(line, want) {
			t.Errorf("log lacks %s: %s", want, line)
		}
	}
	for _, bad := range []string{`"lat"`, `"lng"`, `"city"`, "47.66", "Konstanz"} {
		if strings.Contains(line, bad) {
			t.Errorf("log contains %q: %s", bad, line)
		}
	}
}
