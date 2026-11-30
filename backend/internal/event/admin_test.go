package event

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/geo"
)

const (
	adminEvA = "01JH8K4A1C3D4E5F6G7H8J9K0M" // owned by "bob", upcoming
	adminEvB = "01JH8K4A1C3D4E5F6G7H8J9K0N" // owned by "alice", in the past
	adminEvX = "01JH8K4A1C3D4E5F6G7H8J9K0P" // never seeded
)

// admRecStore counts calls per method and captures UpdateItem inputs.
type admRecStore struct {
	ddb.Store
	mu      sync.Mutex
	counts  map[string]int
	updates []ddb.UpdateInput
	updKeys [][2]string
}

func (s *admRecStore) inc(m string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.counts == nil {
		s.counts = map[string]int{}
	}
	s.counts[m]++
}

func (s *admRecStore) total() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, c := range s.counts {
		n += c
	}
	return n
}

func (s *admRecStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	s.inc("GetItem")
	return s.Store.GetItem(ctx, pk, sk)
}

func (s *admRecStore) PutItem(ctx context.Context, it ddb.Item, o ddb.PutOptions) error {
	s.inc("PutItem")
	return s.Store.PutItem(ctx, it, o)
}

func (s *admRecStore) UpdateItem(ctx context.Context, pk, sk string, in ddb.UpdateInput) (ddb.Item, error) {
	s.inc("UpdateItem")
	s.mu.Lock()
	s.updates = append(s.updates, in)
	s.updKeys = append(s.updKeys, [2]string{pk, sk})
	s.mu.Unlock()
	return s.Store.UpdateItem(ctx, pk, sk, in)
}

func (s *admRecStore) DeleteItem(ctx context.Context, pk, sk string, o ddb.DeleteOptions) error {
	s.inc("DeleteItem")
	return s.Store.DeleteItem(ctx, pk, sk, o)
}

func (s *admRecStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	s.inc("Query")
	return s.Store.Query(ctx, in)
}

type admDeleter struct {
	mu   sync.Mutex
	keys []string
}

func (d *admDeleter) Delete(_ context.Context, key string) error {
	d.mu.Lock()
	d.keys = append(d.keys, key)
	d.mu.Unlock()
	return nil
}

type admEnv struct {
	t    *testing.T
	mux  *http.ServeMux
	mem  *ddb.Memory
	st   *admRecStore
	del  *admDeleter
	clk  time.Time
	seed map[string]ddb.Item
}

func admSeedEvent(id, owner, startsAt string, lat, lng float64, keys []string) Event {
	return Event{
		ID: id, OrganizerID: owner, Status: StatusPublished, Title: "Party " + id,
		Description: "desc", Type: "party", StartsAt: startsAt,
		Address:   Address{Street: "Main St 1", Zip: "70173", City: "Stuttgart", Country: "DE"},
		Location:  Location{Lat: lat, Lng: lng},
		Prices:    []Price{{Label: "Entry", Amount: 500, Currency: "EUR"}},
		Menu:      []MenuItem{},
		ImageKeys: keys, CreatedAt: "2026-06-01T10:00:00Z", UpdatedAt: "2026-06-02T10:00:00Z",
	}
}

func newAdmEnv(t *testing.T) *admEnv {
	t.Helper()
	mem := ddb.NewMemory()
	st := &admRecStore{Store: mem}
	e := &admEnv{t: t, mem: mem, st: st, del: &admDeleter{}, clk: now, seed: map[string]ddb.Item{}}
	for _, ev := range []Event{
		admSeedEvent(adminEvA, "bob", "2026-08-01T20:00:00Z", 47.6503, 9.4797, []string{"images/bob/a.jpg"}),
		admSeedEvent(adminEvB, "alice", "2026-01-01T20:00:00Z", 48.7758, 9.1829, nil),
	} {
		it, err := toItem(ev)
		if err != nil {
			t.Fatal(err)
		}
		if err := mem.PutItem(context.Background(), it, ddb.PutOptions{}); err != nil {
			t.Fatal(err)
		}
		e.seed[ev.ID] = it
	}
	e.mux = http.NewServeMux()
	Register(e.mux, st, hUserPool, hAdminPool,
		WithClock(func() time.Time { return e.clk }), WithImageDeleter(e.del))
	return e
}

func (e *admEnv) do(c *auth.Claims, method, path string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	if c != nil {
		req = auth.WithClaims(req, *c)
	}
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, req)
	return rec
}

func (e *admEnv) item(id string) ddb.Item {
	e.t.Helper()
	it, err := e.mem.GetItem(context.Background(), "EVENT#"+id, "META")
	if err != nil {
		e.t.Fatalf("get %s: %v", id, err)
	}
	return it
}

func admClaims() *auth.Claims { return &auth.Claims{Sub: "admin-1", Issuer: hIssAdmin} }

func admDelete(e *admEnv, id string) *httptest.ResponseRecorder {
	return e.do(admClaims(), "DELETE", "/admin/events/"+id)
}

func TestAdminSoftDeleteAC1(t *testing.T) { // AC-1
	for _, id := range []string{adminEvA, adminEvB} { // other owner / past event
		t.Run(id, func(t *testing.T) {
			e := newAdmEnv(t)
			rec := admDelete(e, id)
			if rec.Code != 204 || rec.Body.Len() != 0 {
				t.Fatalf("status %d body %q", rec.Code, rec.Body.String())
			}
			got := e.item(id)
			ts := now.Format(TimeLayout)
			if attr(got, "status") != "deleted" || attr(got, "deletedBy") != "admin-1" ||
				attr(got, "deletedAt") != ts || attr(got, "updatedAt") != ts {
				t.Fatalf("audit fields wrong: %v", got)
			}
			// all other attributes unchanged
			want := map[string]any{}
			for k, v := range e.seed[id] {
				want[k] = v
			}
			for _, k := range []string{"status", "updatedAt", "GSI1PK", "GSI1SK"} {
				delete(want, k)
			}
			rest := map[string]any{}
			for k, v := range got {
				rest[k] = v
			}
			for _, k := range []string{"status", "deletedBy", "deletedAt", "updatedAt"} {
				delete(rest, k)
			}
			if !reflect.DeepEqual(want, rest) {
				t.Fatalf("other fields changed:\nwant %v\ngot  %v", want, rest)
			}
		})
	}
}

func TestAdminSoftDeleteAC2(t *testing.T) { // AC-2
	e := newAdmEnv(t)
	cell := "GEO#" + geo.Encode(47.6503, 9.4797, geoPrecision)
	q := ddb.QueryInput{Index: "GSI1", Key: ddb.KeyCondition{PKName: "GSI1PK", PKValue: cell}, ScanForward: true}
	before, err := e.mem.Query(context.Background(), q)
	if err != nil || len(before.Items) != 1 {
		t.Fatalf("precondition: %v %d", err, len(before.Items))
	}
	wantGSI2 := attr(e.seed[adminEvA], "GSI2PK") + "|" + attr(e.seed[adminEvA], "GSI2SK")
	if rec := admDelete(e, adminEvA); rec.Code != 204 {
		t.Fatalf("status %d", rec.Code)
	}
	got := e.item(adminEvA)
	if _, ok := got["GSI1PK"]; ok {
		t.Error("GSI1PK still present")
	}
	if _, ok := got["GSI1SK"]; ok {
		t.Error("GSI1SK still present")
	}
	if attr(got, "GSI2PK")+"|"+attr(got, "GSI2SK") != wantGSI2 || attr(got, "GSI2PK") == "" {
		t.Errorf("GSI2 changed: %v", got)
	}
	after, err := e.mem.Query(context.Background(), q)
	if err != nil || len(after.Items) != 0 {
		t.Fatalf("GSI1 query after delete: %v %d", err, len(after.Items))
	}
}

func TestAdminSoftDeleteAC3(t *testing.T) { // AC-3
	e := newAdmEnv(t)
	if rec := admDelete(e, adminEvA); rec.Code != 204 {
		t.Fatalf("status %d", rec.Code)
	}
	if e.st.total() != 1 || e.st.counts["UpdateItem"] != 1 {
		t.Fatalf("calls %v", e.st.counts)
	}
	if k := e.st.updKeys[0]; k != [2]string{"EVENT#" + adminEvA, "META"} {
		t.Fatalf("key %v", k)
	}
	in := e.st.updates[0]
	if in.Condition != "attribute_exists(PK) AND #status = :published" {
		t.Fatalf("condition %q", in.Condition)
	}
	if in.Names["#status"] != "status" {
		t.Fatalf("names %v", in.Names)
	}
}

func TestAdminSoftDeleteAC4(t *testing.T) { // AC-4
	e := newAdmEnv(t)
	wantStatus(t, admDelete(e, adminEvX), 404, "EVENT_NOT_FOUND")
	if _, err := e.mem.GetItem(context.Background(), "EVENT#"+adminEvX, "META"); err == nil {
		t.Fatal("item created for unknown id")
	}
	if rec := admDelete(e, adminEvA); rec.Code != 204 {
		t.Fatalf("first delete %d", rec.Code)
	}
	first := e.item(adminEvA)
	e.clk = e.clk.Add(48 * time.Hour)
	wantStatus(t, admDelete(e, adminEvA), 404, "EVENT_NOT_FOUND")
	if !reflect.DeepEqual(first, e.item(adminEvA)) {
		t.Fatalf("item changed by second delete:\n%v\n%v", first, e.item(adminEvA))
	}
	other := &auth.Claims{Sub: "admin-2", Issuer: hIssAdmin}
	wantStatus(t, e.do(other, "DELETE", "/admin/events/"+adminEvA), 404, "EVENT_NOT_FOUND")
	if attr(e.item(adminEvA), "deletedBy") != "admin-1" {
		t.Fatal("deletedBy overwritten")
	}
}

func TestAdminSoftDeleteAC5(t *testing.T) { // AC-5
	e := newAdmEnv(t)
	if rec := admDelete(e, adminEvA); rec.Code != 204 {
		t.Fatalf("status %d", rec.Code)
	}
	if len(e.del.keys) != 0 {
		t.Fatalf("deleter called: %v", e.del.keys)
	}
	got, err := fromItem(e.item(adminEvA))
	if err != nil || !reflect.DeepEqual(got.ImageKeys, []string{"images/bob/a.jpg"}) {
		t.Fatalf("imageKeys %v %v", got.ImageKeys, err)
	}
}

func TestAdminSoftDeleteAC6(t *testing.T) { // AC-6
	for name, id := range map[string]string{
		"short":     "abc",
		"25 chars":  "01JH8K4A1C3D4E5F6G7H8J9K0",
		"27 chars":  "01JH8K4A1C3D4E5F6G7H8J9K0MM",
		"invalid U": "01JH8K4A1C3D4E5F6G7H8J9K0U",
		"invalid L": "01JH8K4A1C3D4E5F6G7H8J9K0L",
		"overflow":  "8ZZZZZZZZZZZZZZZZZZZZZZZZZ",
		"punct":     "01JH8K4A1C3D4E5F6G7H8J9K-M",
	} {
		t.Run(name, func(t *testing.T) {
			e := newAdmEnv(t)
			wantStatus(t, admDelete(e, id), 400, "VALIDATION_ERROR")
			if e.st.total() != 0 {
				t.Fatalf("store called: %v", e.st.counts)
			}
		})
	}
}

func TestAdminSoftDeleteAC7(t *testing.T) { // AC-7
	cases := []struct {
		name string
		c    *auth.Claims
		code int
		err  string
	}{
		{"viewer", &auth.Claims{Sub: "v", Issuer: hIssUser}, 403, "FORBIDDEN"},
		{"creator", &auth.Claims{Sub: "c", Issuer: hIssUser, Groups: []string{"creator"}}, 403, "FORBIDDEN"},
		{"creator owning the event", &auth.Claims{Sub: "bob", Issuer: hIssUser, Groups: []string{"creator"}}, 403, "FORBIDDEN"},
		{"unknown issuer", &auth.Claims{Sub: "x", Issuer: "https://evil.example/pool"}, 403, "FORBIDDEN"},
		{"no claims", nil, 401, "UNAUTHORIZED"},
		{"empty sub", &auth.Claims{Issuer: hIssAdmin}, 401, "UNAUTHORIZED"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newAdmEnv(t)
			wantStatus(t, e.do(tc.c, "DELETE", "/admin/events/"+adminEvA), tc.code, tc.err)
			if e.st.total() != 0 {
				t.Fatalf("store called: %v", e.st.counts)
			}
			if attr(e.item(adminEvA), "status") != "published" {
				t.Fatal("event changed")
			}
		})
	}
}

func TestAdminSoftDeleteAC8(t *testing.T) { // AC-8
	e := newAdmEnv(t)
	if rec := admDelete(e, adminEvA); rec.Code != 204 {
		t.Fatalf("status %d", rec.Code)
	}
	owner := creator("bob")
	body := `{"title":"x","type":"party","startsAt":"2026-12-18T18:00:00Z","address":{"street":"Main St 1","zip":"70173","city":"Stuttgart","country":"DE"},"location":{"lat":47.65,"lng":9.47}}`
	req := httptest.NewRequest("PUT", "/events/"+adminEvA, strings.NewReader(body))
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, auth.WithClaims(req, owner))
	wantStatus(t, rec, 404, "EVENT_NOT_FOUND")
	wantStatus(t, e.do(&owner, "DELETE", "/events/"+adminEvA), 404, "EVENT_NOT_FOUND")
	if attr(e.item(adminEvA), "status") != "deleted" {
		t.Fatal("item no longer deleted")
	}
}

func TestAdminSoftDeleteAC9(t *testing.T) { // AC-9
	e := newAdmEnv(t)
	if rec := admDelete(e, adminEvA); rec.Code != 204 {
		t.Fatalf("status %d", rec.Code)
	}
	owner := creator("bob")
	rec := e.do(&owner, "GET", "/me/events")
	wantStatus(t, rec, 200, "")
	raw := decode[struct {
		Items []map[string]any `json:"items"`
	}](t, rec)
	if len(raw.Items) != 1 {
		t.Fatalf("items %v", raw.Items)
	}
	it := raw.Items[0]
	if it["status"] != "deleted" || it["deletedAt"] != now.Format(TimeLayout) {
		t.Fatalf("item %v", it)
	}
	if _, ok := it["deletedBy"]; ok {
		t.Fatal("deletedBy leaked")
	}
	if strings.Contains(rec.Body.String(), "admin-1") {
		t.Fatal("admin sub leaked")
	}
}
