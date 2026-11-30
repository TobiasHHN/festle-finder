package event

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/ddb"
)

const (
	hUserPool  = "eu-central-1_USERS"
	hAdminPool = "eu-central-1_ADMIN"
	hIssUser   = "https://cognito-idp.eu-central-1.amazonaws.com/" + hUserPool
	hIssAdmin  = "https://cognito-idp.eu-central-1.amazonaws.com/" + hAdminPool
)

// hRecStore wraps a Store and records every call.
type hRecStore struct {
	ddb.Store
	mu    sync.Mutex
	calls []string
}

func (s *hRecStore) rec(c string) {
	s.mu.Lock()
	s.calls = append(s.calls, c)
	s.mu.Unlock()
}

func (s *hRecStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	s.rec("GetItem")
	return s.Store.GetItem(ctx, pk, sk)
}

func (s *hRecStore) PutItem(ctx context.Context, it ddb.Item, o ddb.PutOptions) error {
	s.rec("PutItem")
	return s.Store.PutItem(ctx, it, o)
}

func (s *hRecStore) UpdateItem(ctx context.Context, pk, sk string, in ddb.UpdateInput) (ddb.Item, error) {
	s.rec("UpdateItem")
	return s.Store.UpdateItem(ctx, pk, sk, in)
}

func (s *hRecStore) DeleteItem(ctx context.Context, pk, sk string, o ddb.DeleteOptions) error {
	s.rec("DeleteItem")
	return s.Store.DeleteItem(ctx, pk, sk, o)
}

func (s *hRecStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	s.rec("Query")
	if in.Key.PKName == "" || in.Key.PKValue == "" {
		s.rec("QueryWithoutKey")
	}
	return s.Store.Query(ctx, in)
}

func (s *hRecStore) count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.calls)
}

type env struct {
	t     *testing.T
	mux   *http.ServeMux
	store *hRecStore
	mem   *ddb.Memory
}

func newEnv(t *testing.T) *env {
	t.Helper()
	mem := ddb.NewMemory()
	st := &hRecStore{Store: mem}
	mux := http.NewServeMux()
	n := 0
	Register(mux, st, hUserPool, hAdminPool,
		WithClock(func() time.Time { return now }),
		WithIDGenerator(func() string { n++; return fmt.Sprintf("E%03d", n) }))
	return &env{t: t, mux: mux, store: st, mem: mem}
}

func creator(sub string) auth.Claims {
	return auth.Claims{Sub: sub, Issuer: hIssUser, Groups: []string{"creator"}}
}

func (e *env) do(c *auth.Claims, method, path string, body any) *httptest.ResponseRecorder {
	e.t.Helper()
	var rd *bytes.Reader
	switch b := body.(type) {
	case nil:
		rd = bytes.NewReader(nil)
	case string:
		rd = bytes.NewReader([]byte(b))
	default:
		j, err := json.Marshal(b)
		if err != nil {
			e.t.Fatal(err)
		}
		rd = bytes.NewReader(j)
	}
	req := httptest.NewRequest(method, path, rd)
	if c != nil {
		req = auth.WithClaims(req, *c)
	}
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, req)
	return rec
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return v
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d; body %s", rec.Code, status, rec.Body.String())
	}
	if code != "" {
		got := decode[struct {
			Error struct{ Code string }
		}](t, rec).Error.Code
		if got != code {
			t.Fatalf("code = %q, want %q", got, code)
		}
	}
}

func validBody() map[string]any {
	return map[string]any{
		"title": "Summer Party", "type": "party", "startsAt": "2026-07-18T18:00:00Z",
		"address":  map[string]any{"street": "Main St 1", "zip": "70173", "city": "Stuttgart", "country": "DE"},
		"location": map[string]any{"lat": 47.6503, "lng": 9.4797},
	}
}

func (e *env) create(sub string) Event {
	e.t.Helper()
	c := creator(sub)
	rec := e.do(&c, "POST", "/events", validBody())
	wantStatus(e.t, rec, 201, "")
	return decode[Event](e.t, rec)
}

func TestHandlerCreate(t *testing.T) { // AC-1
	e := newEnv(t)
	c := creator("alice")
	rec := e.do(&c, "POST", "/events", validBody())
	wantStatus(t, rec, 201, "")
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type %q", ct)
	}
	ev := decode[Event](t, rec)
	ts := now.Format(TimeLayout)
	if ev.ID != "E001" || ev.OrganizerID != "alice" || ev.Status != "published" ||
		ev.Title != "Summer Party" || ev.CreatedAt != ts || ev.UpdatedAt != ts {
		t.Fatalf("event %+v", ev)
	}
	var raw map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &raw)
	for _, k := range []string{"prices", "menu", "imageKeys"} {
		if a, ok := raw[k].([]any); !ok || len(a) != 0 {
			t.Errorf("%s = %v, want []", k, raw[k])
		}
	}
	it := mustGet(t, e.mem, "E001")
	for k, v := range map[string]string{
		"GSI1PK": "GEO#u0qx", "GSI1SK": "2026-07-18T18:00:00Z#E001",
		"GSI2PK": "ORG#alice", "GSI2SK": "2026-07-18T18:00:00Z#E001",
	} {
		if got := attr(it, k); got != v {
			t.Errorf("%s = %q, want %q", k, got, v)
		}
	}
}

func TestHandlerServerOwnedFieldsIgnored(t *testing.T) { // AC-2
	e := newEnv(t)
	c := creator("alice")
	b := validBody()
	b["id"] = "HACK"
	b["organizerId"] = "mallory"
	b["status"] = "deleted"
	b["imageKeys"] = []string{"x"}
	b["createdAt"] = "2000-01-01T00:00:00Z"
	b["updatedAt"] = "2000-01-01T00:00:00Z"
	b["unknown"] = 1
	rec := e.do(&c, "POST", "/events", b)
	wantStatus(t, rec, 201, "")
	ev := decode[Event](t, rec)
	if ev.ID != "E001" || ev.OrganizerID != "alice" || ev.Status != "published" ||
		len(ev.ImageKeys) != 0 || ev.CreatedAt != now.Format(TimeLayout) {
		t.Fatalf("server-owned fields taken from client: %+v", ev)
	}
	// 007 AC-10: PUT now honours imageKeys (an invalid "x" is a 400), so the
	// ignore-client-value check on PUT no longer includes that field.
	delete(b, "imageKeys")
	rec = e.do(&c, "PUT", "/events/E001", b)
	wantStatus(t, rec, 200, "")
	ev = decode[Event](t, rec)
	if ev.ID != "E001" || ev.OrganizerID != "alice" || ev.Status != "published" ||
		len(ev.ImageKeys) != 0 || ev.CreatedAt != now.Format(TimeLayout) {
		t.Fatalf("PUT: server-owned fields taken from client: %+v", ev)
	}
}

func TestHandlerCreateValidation(t *testing.T) { // AC-3
	long := strings.Repeat("a", 33*1024)
	tests := []struct {
		name string
		body func() any
	}{
		{"missing title", func() any { b := validBody(); delete(b, "title"); return b }},
		{"bad type", func() any { b := validBody(); b["type"] = "rave"; return b }},
		{"lat out of range", func() any { b := validBody(); b["location"] = map[string]any{"lat": 91, "lng": 0}; return b }},
		{"missing location", func() any { b := validBody(); delete(b, "location"); return b }},
		{"invalid json", func() any { return `{"title":` }},
		{"empty body", func() any { return "" }},
		{"trailing garbage", func() any { j, _ := json.Marshal(validBody()); return string(j) + "xyz" }},
		{"non-integer amount", func() any {
			b := validBody()
			b["prices"] = []any{map[string]any{"label": "x", "amount": 10.5, "currency": "EUR"}}
			return b
		}},
		{"body too large", func() any { b := validBody(); b["description"] = long; return b }},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			c := creator("alice")
			rec := e.do(&c, "POST", "/events", tc.body())
			wantStatus(t, rec, 400, "VALIDATION_ERROR")
			if e.store.count() != 0 {
				t.Fatalf("store touched: %v", e.store.calls)
			}
			if strings.Contains(rec.Body.String(), "aaaa") {
				t.Fatal("body echoed")
			}
		})
	}
}

func TestHandlerPastStartsAt(t *testing.T) { // AC-4
	e := newEnv(t)
	c := creator("alice")
	b := validBody()
	b["startsAt"] = "2026-06-01T10:00:00Z"
	wantStatus(t, e.do(&c, "POST", "/events", b), 400, "VALIDATION_ERROR")
	e.create("alice")
	rec := e.do(&c, "PUT", "/events/E001", b)
	wantStatus(t, rec, 200, "")
	if got := decode[Event](t, rec).StartsAt; got != "2026-06-01T10:00:00Z" {
		t.Fatalf("startsAt %q", got)
	}
}

func TestHandlerReplace(t *testing.T) { // AC-5
	e := newEnv(t)
	orig := e.create("alice")
	c := creator("alice")
	b := validBody()
	b["title"] = "Renamed"
	b["menu"] = []any{map[string]any{"name": "Beer"}}
	wantStatus(t, e.do(&c, "PUT", "/events/E001", b), 200, "")
	delete(b, "menu")
	rec := e.do(&c, "PUT", "/events/E001", b)
	wantStatus(t, rec, 200, "")
	ev := decode[Event](t, rec)
	if ev.Title != "Renamed" || ev.ID != orig.ID || ev.OrganizerID != "alice" ||
		ev.CreatedAt != orig.CreatedAt || ev.Status != "published" {
		t.Fatalf("event %+v", ev)
	}
	if !strings.Contains(rec.Body.String(), `"menu":[]`) {
		t.Fatalf("body %s", rec.Body.String())
	}
}

func TestHandlerOtherOwnerForbidden(t *testing.T) { // AC-6
	e := newEnv(t)
	e.create("alice")
	before := mustGet(t, e.mem, "E001")
	bob := creator("bob")
	b := validBody()
	b["title"] = "Hijacked"
	wantStatus(t, e.do(&bob, "PUT", "/events/E001", b), 403, "FORBIDDEN")
	wantStatus(t, e.do(&bob, "DELETE", "/events/E001", nil), 403, "FORBIDDEN")
	after := mustGet(t, e.mem, "E001")
	if attr(after, "title") != attr(before, "title") || attr(after, "status") != "published" {
		t.Fatal("event changed")
	}
}

func TestHandlerNotFound(t *testing.T) { // AC-7
	e := newEnv(t)
	c := creator("alice")
	wantStatus(t, e.do(&c, "PUT", "/events/NOPE", validBody()), 404, "EVENT_NOT_FOUND")
	wantStatus(t, e.do(&c, "DELETE", "/events/NOPE", nil), 404, "EVENT_NOT_FOUND")
}

func TestHandlerDelete(t *testing.T) { // AC-9
	e := newEnv(t)
	e.create("alice")
	c := creator("alice")
	rec := e.do(&c, "DELETE", "/events/E001", nil)
	wantStatus(t, rec, 204, "")
	if rec.Body.Len() != 0 {
		t.Fatalf("body %q", rec.Body.String())
	}
	wantStatus(t, e.do(&c, "DELETE", "/events/E001", nil), 404, "EVENT_NOT_FOUND")
	wantStatus(t, e.do(&c, "PUT", "/events/E001", validBody()), 404, "EVENT_NOT_FOUND")
}

type listResp struct {
	Items      []Event `json:"items"`
	NextCursor *string `json:"nextCursor"`
}

func TestHandlerListMineOwnOnly(t *testing.T) { // AC-10
	e := newEnv(t)
	alice, bob := creator("alice"), creator("bob")
	mk := func(c auth.Claims, startsAt string) {
		b := validBody()
		b["startsAt"] = startsAt
		wantStatus(t, e.do(&c, "POST", "/events", b), 201, "")
	}
	mk(alice, "2026-09-01T10:00:00Z") // E001
	mk(bob, "2026-08-01T10:00:00Z")   // E002
	mk(alice, "2026-08-01T10:00:00Z") // E003
	mk(alice, "2026-10-01T10:00:00Z") // E004
	// E004 carries status "deleted" (soft state) and must still be listed.
	if _, err := e.mem.UpdateItem(context.Background(), "EVENT#E004", "META", ddb.UpdateInput{
		Expression: "SET #s = :d", Names: map[string]string{"#s": "status"},
		Values: ddb.Item{":d": str("deleted")},
	}); err != nil {
		t.Fatal(err)
	}
	rec := e.do(&alice, "GET", "/me/events", nil)
	wantStatus(t, rec, 200, "")
	r := decode[listResp](t, rec)
	var ids []string
	for _, ev := range r.Items {
		ids = append(ids, ev.ID)
		if ev.OrganizerID != "alice" {
			t.Fatalf("foreign event %+v", ev)
		}
	}
	if strings.Join(ids, ",") != "E003,E001,E004" {
		t.Fatalf("ids = %v", ids)
	}
	if r.NextCursor != nil {
		t.Fatalf("nextCursor %v", *r.NextCursor)
	}
	carol := creator("carol")
	rec = e.do(&carol, "GET", "/me/events", nil)
	wantStatus(t, rec, 200, "")
	if !strings.Contains(rec.Body.String(), `"items":[]`) || !strings.Contains(rec.Body.String(), `"nextCursor":null`) {
		t.Fatalf("body %s", rec.Body.String())
	}
}

func TestHandlerListMinePaging(t *testing.T) { // AC-11
	e := newEnv(t)
	c := creator("alice")
	for i := 1; i <= 5; i++ {
		b := validBody()
		b["startsAt"] = fmt.Sprintf("2026-08-0%dT10:00:00Z", i)
		wantStatus(t, e.do(&c, "POST", "/events", b), 201, "")
	}
	var sizes []int
	var seen []string
	path := "/me/events?limit=2"
	for i := 0; i < 5; i++ {
		rec := e.do(&c, "GET", path, nil)
		wantStatus(t, rec, 200, "")
		r := decode[listResp](t, rec)
		sizes = append(sizes, len(r.Items))
		for _, ev := range r.Items {
			seen = append(seen, ev.ID)
		}
		if r.NextCursor == nil {
			break
		}
		path = "/me/events?limit=2&cursor=" + *r.NextCursor
	}
	if fmt.Sprint(sizes) != "[2 2 1]" || strings.Join(seen, ",") != "E001,E002,E003,E004,E005" {
		t.Fatalf("sizes %v ids %v", sizes, seen)
	}
	for _, q := range []string{"limit=0", "limit=101", "limit=abc", "limit=-1", "cursor=!!!notacursor", "cursor=e30"} {
		wantStatus(t, e.do(&c, "GET", "/me/events?"+q, nil), 400, "VALIDATION_ERROR")
	}
}

func TestHandlerCursorBoundToOwner(t *testing.T) { // AC-14
	e := newEnv(t)
	a, b := creator("alice"), creator("bob")
	for i := 0; i < 3; i++ {
		e.create("alice")
	}
	r := decode[listResp](t, e.do(&a, "GET", "/me/events?limit=1", nil))
	if r.NextCursor == nil {
		t.Fatal("no cursor")
	}
	wantStatus(t, e.do(&b, "GET", "/me/events?cursor="+*r.NextCursor, nil), 400, "VALIDATION_ERROR")
}

var hRoutes = []struct{ method, path string }{
	{"POST", "/events"}, {"PUT", "/events/E001"}, {"DELETE", "/events/E001"}, {"GET", "/me/events"},
}

func TestHandlerUnauthenticated(t *testing.T) { // AC-12
	for _, rt := range hRoutes {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			e := newEnv(t)
			wantStatus(t, e.do(nil, rt.method, rt.path, validBody()), 401, "UNAUTHORIZED")
			empty := auth.Claims{Issuer: hIssUser, Groups: []string{"creator"}}
			wantStatus(t, e.do(&empty, rt.method, rt.path, validBody()), 401, "UNAUTHORIZED")
			if e.store.count() != 0 {
				t.Fatal("store touched")
			}
		})
	}
}

func TestHandlerRoleRequired(t *testing.T) { // AC-13
	cases := []struct {
		name string
		c    auth.Claims
	}{
		{"viewer", auth.Claims{Sub: "v", Issuer: hIssUser}},
		{"admin with creator group", auth.Claims{Sub: "a", Issuer: hIssAdmin, Groups: []string{"creator"}}},
		{"unknown issuer", auth.Claims{Sub: "x", Issuer: "https://evil.example/pool", Groups: []string{"creator"}}},
	}
	for _, rt := range hRoutes {
		for _, tc := range cases {
			t.Run(rt.method+" "+rt.path+" "+tc.name, func(t *testing.T) {
				e := newEnv(t)
				c := tc.c
				// invalid body proves auth runs before body parsing
				rec := e.do(&c, rt.method, rt.path, "not json")
				wantStatus(t, rec, 403, "FORBIDDEN")
				if e.store.count() != 0 {
					t.Fatalf("store touched: %v", e.store.calls)
				}
			})
		}
	}
	// empty pool IDs fail closed
	mux := http.NewServeMux()
	st := &hRecStore{Store: ddb.NewMemory()}
	Register(mux, st, "", "")
	req := auth.WithClaims(httptest.NewRequest("GET", "/me/events", nil), creator("alice"))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	wantStatus(t, rec, 403, "FORBIDDEN")
	if st.count() != 0 {
		t.Fatal("store touched")
	}
}

func TestHandlerOnlyKeyedOperations(t *testing.T) { // AC-15
	e := newEnv(t)
	e.create("alice")
	c := creator("alice")
	e.do(&c, "GET", "/me/events", nil)
	e.do(&c, "PUT", "/events/E001", validBody())
	e.do(&c, "DELETE", "/events/E001", nil)
	allowed := map[string]bool{"GetItem": true, "PutItem": true, "DeleteItem": true, "Query": true}
	for _, call := range e.store.calls {
		if !allowed[call] {
			t.Fatalf("unexpected store call %s in %v", call, e.store.calls)
		}
	}
}

type hFailStore struct{ ddb.Store }

func (hFailStore) PutItem(context.Context, ddb.Item, ddb.PutOptions) error {
	return fmt.Errorf("boom")
}

func TestHandlerStoreErrorIs500Generic(t *testing.T) {
	e := newEnv(t)
	e.store.Store = hFailStore{e.mem}
	c := creator("alice")
	rec := e.do(&c, "POST", "/events", validBody())
	wantStatus(t, rec, 500, "INTERNAL")
	if strings.Contains(rec.Body.String(), "boom") {
		t.Fatal("leaked error detail")
	}
}
