package orgreq

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/cognito"
	"partyfinder/backend/internal/platform/ddb"
)

const (
	hUserPool  = "eu-central-1_USERS"
	hAdminPool = "eu-central-1_ADMIN"
	hIssUser   = "https://cognito-idp.eu-central-1.amazonaws.com/" + hUserPool
	hIssAdmin  = "https://cognito-idp.eu-central-1.amazonaws.com/" + hAdminPool
	hIssOther  = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_OTHER"
)

var hNow = time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)

// hRecStore wraps a Store, records every call and can fail all calls.
type hRecStore struct {
	ddb.Store
	mu    sync.Mutex
	calls []string
	fail  error
}

func (s *hRecStore) rec(c string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, c)
	return s.fail
}

func (s *hRecStore) count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.calls)
}

func (s *hRecStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	if err := s.rec("GetItem"); err != nil {
		return nil, err
	}
	return s.Store.GetItem(ctx, pk, sk)
}

func (s *hRecStore) PutItem(ctx context.Context, it ddb.Item, o ddb.PutOptions) error {
	if err := s.rec("PutItem"); err != nil {
		return err
	}
	return s.Store.PutItem(ctx, it, o)
}

func (s *hRecStore) UpdateItem(ctx context.Context, pk, sk string, in ddb.UpdateInput) (ddb.Item, error) {
	if err := s.rec("UpdateItem"); err != nil {
		return nil, err
	}
	return s.Store.UpdateItem(ctx, pk, sk, in)
}

func (s *hRecStore) DeleteItem(ctx context.Context, pk, sk string, o ddb.DeleteOptions) error {
	_ = s.rec("DeleteItem")
	return s.Store.DeleteItem(ctx, pk, sk, o)
}

func (s *hRecStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	c := "Query"
	if in.Key.PKName == "" || in.Key.PKValue == "" {
		c = "QueryWithoutKey"
	}
	if err := s.rec(c); err != nil {
		return ddb.QueryOutput{}, err
	}
	return s.Store.Query(ctx, in)
}

type hGroups struct {
	mu    sync.Mutex
	calls []string
	err   error
}

func (g *hGroups) AddToCreator(_ context.Context, u string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.calls = append(g.calls, u)
	return g.err
}

func (g *hGroups) count() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.calls)
}

type hEnv struct {
	t      *testing.T
	mux    *http.ServeMux
	store  *hRecStore
	mem    *ddb.Memory
	groups *hGroups
	seed   *Service // seeds through the domain service, bypassing the recorder
}

func hNewEnv(t *testing.T) *hEnv {
	t.Helper()
	mem := ddb.NewMemory()
	st := &hRecStore{Store: mem}
	g := &hGroups{}
	clk := func() time.Time { return hNow }
	mux := http.NewServeMux()
	Register(mux, st, g, hUserPool, hAdminPool, WithClock(clk))
	return &hEnv{t: t, mux: mux, store: st, mem: mem, groups: g, seed: NewService(mem, &hGroups{}, clk)}
}

func hViewer(sub string) *auth.Claims {
	return &auth.Claims{Sub: sub, Issuer: hIssUser}
}
func hCreator(sub string) *auth.Claims {
	return &auth.Claims{Sub: sub, Issuer: hIssUser, Groups: []string{"creator"}}
}
func hAdmin(sub string) *auth.Claims { return &auth.Claims{Sub: sub, Issuer: hIssAdmin} }
func hOther(sub string) *auth.Claims { return &auth.Claims{Sub: sub, Issuer: hIssOther} }

func (e *hEnv) do(c *auth.Claims, method, path string, body any) *httptest.ResponseRecorder {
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

func hDecode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return v
}

func hWant(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d; body %s", rec.Code, status, rec.Body.String())
	}
	if code != "" {
		got := hDecode[struct{ Error struct{ Code string } }](t, rec).Error.Code
		if got != code {
			t.Fatalf("code = %q, want %q", got, code)
		}
	}
}

func hBody() map[string]any {
	return map[string]any{"displayName": "DJ Test", "contact": "dj@example.com", "note": "hi"}
}

func (e *hEnv) hSeed(sub string) {
	e.t.Helper()
	if _, err := e.seed.Create(context.Background(), sub, validIn); err != nil {
		e.t.Fatal(err)
	}
}

func (e *hEnv) hSeedStatus(sub, status string) {
	e.t.Helper()
	e.hSeed(sub)
	var err error
	switch status {
	case StatusApproved:
		_, err = e.seed.Approve(context.Background(), "adm", sub)
	case StatusRejected:
		_, err = e.seed.Reject(context.Background(), "adm", sub)
	}
	if err != nil {
		e.t.Fatal(err)
	}
}

func (e *hEnv) hStatus(sub string) string {
	e.t.Helper()
	it, err := e.mem.GetItem(context.Background(), "USER#"+sub, "ORGREQ")
	if err != nil {
		e.t.Fatal(err)
	}
	return s(it, "status")
}

func (e *hEnv) hAssertUntouched() {
	e.t.Helper()
	if n := e.store.count(); n != 0 {
		e.t.Fatalf("store calls = %v", e.store.calls)
	}
	if n := e.groups.count(); n != 0 {
		e.t.Fatalf("group calls = %v", e.groups.calls)
	}
}

func TestHandlerCreate(t *testing.T) { // AC-1
	e := hNewEnv(t)
	rec := e.do(hViewer("u1"), "POST", "/organizer-requests", hBody())
	hWant(t, rec, 201, "")
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type = %q", ct)
	}
	raw := hDecode[map[string]any](t, rec)
	if raw["userId"] != "u1" || raw["status"] != "pending" || raw["displayName"] != "DJ Test" ||
		raw["createdAt"] != "2026-05-01T10:00:00Z" || raw["updatedAt"] != raw["createdAt"] {
		t.Fatalf("body = %v", raw)
	}
	if v, ok := raw["decidedBy"]; !ok || v != nil {
		t.Fatalf("decidedBy = %v, %v", v, ok)
	}
	if v, ok := raw["decidedAt"]; !ok || v != nil {
		t.Fatalf("decidedAt = %v, %v", v, ok)
	}
	if got := e.hStatus("u1"); got != "pending" {
		t.Fatalf("stored status = %s", got)
	}
}

func TestHandlerCreateValidation(t *testing.T) { // AC-2
	long := strings.Repeat("x", 5000)
	cases := map[string]any{
		"empty displayName": map[string]any{"displayName": "", "contact": "a@b.de"},
		"empty contact":     map[string]any{"displayName": "DJ", "contact": ""},
		"long note":         map[string]any{"displayName": "DJ", "contact": "a@b.de", "note": strings.Repeat("n", 1000)},
		"invalid json":      "{not json",
		"empty body":        "",
		"trailing data":     `{"displayName":"DJ","contact":"a@b.de"} {}`,
		"too large":         map[string]any{"displayName": "DJ", "contact": "a@b.de", "note": long},
		"wrong type":        `{"displayName":1,"contact":"a"}`,
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			e := hNewEnv(t)
			hWant(t, e.do(hViewer("u1"), "POST", "/organizer-requests", body), 400, "VALIDATION_ERROR")
			if _, err := e.mem.GetItem(context.Background(), "USER#u1", "ORGREQ"); !errors.Is(err, ddb.ErrNotFound) {
				t.Fatal("item stored on 400")
			}
			for _, c := range e.store.calls {
				if c == "PutItem" {
					t.Fatal("PutItem called on 400")
				}
			}
		})
	}
}

func TestHandlerCreateIgnoresIdentityFields(t *testing.T) { // AC-2, AC-14
	e := hNewEnv(t)
	body := hBody()
	body["userId"], body["status"], body["decidedBy"], body["createdAt"] = "victim", "approved", "me", "2000-01-01T00:00:00Z"
	hWant(t, e.do(hViewer("u1"), "POST", "/organizer-requests", body), 201, "")
	if got := e.hStatus("u1"); got != "pending" {
		t.Fatalf("status = %s", got)
	}
	if _, err := e.mem.GetItem(context.Background(), "USER#victim", "ORGREQ"); !errors.Is(err, ddb.ErrNotFound) {
		t.Fatal("stored under body userId")
	}
}

func TestHandlerCreateConflicts(t *testing.T) { // AC-3
	e := hNewEnv(t)
	e.hSeed("p")
	hWant(t, e.do(hViewer("p"), "POST", "/organizer-requests", hBody()), 409, "REQUEST_PENDING")
	e.hSeedStatus("a", StatusApproved)
	hWant(t, e.do(hViewer("a"), "POST", "/organizer-requests", hBody()), 409, "ALREADY_APPROVED")
	if got := e.hStatus("a"); got != "approved" {
		t.Fatalf("status = %s", got)
	}
}

func TestHandlerRerequestAfterRejection(t *testing.T) { // AC-4
	e := hNewEnv(t)
	e.hSeedStatus("r", StatusRejected)
	rec := e.do(hViewer("r"), "POST", "/organizer-requests", hBody())
	hWant(t, rec, 201, "")
	if got := hDecode[Request](t, rec); got.Status != "pending" || got.DecidedBy != nil {
		t.Fatalf("got %+v", got)
	}
	if got := e.hStatus("r"); got != "pending" {
		t.Fatalf("status = %s", got)
	}
}

func TestHandlerCreateCreatorToken(t *testing.T) { // AC-5
	e := hNewEnv(t)
	hWant(t, e.do(hCreator("c"), "POST", "/organizer-requests", hBody()), 409, "ALREADY_APPROVED")
	hWant(t, e.do(hCreator("c"), "POST", "/organizer-requests", "{not json"), 409, "ALREADY_APPROVED")
	e.hAssertUntouched()
}

func TestHandlerGetMine(t *testing.T) { // AC-6
	e := hNewEnv(t)
	e.hSeed("u1")
	for _, c := range []*auth.Claims{hViewer("u1"), hCreator("u1")} {
		rec := e.do(c, "GET", "/me/organizer-request", nil)
		hWant(t, rec, 200, "")
		if got := hDecode[Request](t, rec); got.UserID != "u1" || got.Status != "pending" {
			t.Fatalf("got %+v", got)
		}
	}
	hWant(t, e.do(hViewer("nobody"), "GET", "/me/organizer-request", nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")
}

func hSteppingSeed(mem *ddb.Memory) *Service {
	clk := hNow
	return NewService(mem, &hGroups{}, func() time.Time { clk = clk.Add(time.Minute); return clk })
}

func TestHandlerList(t *testing.T) { // AC-7
	e := hNewEnv(t)
	seed := hSteppingSeed(e.mem)
	for _, u := range []string{"a", "b", "c"} {
		if _, err := seed.Create(context.Background(), u, validIn); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := seed.Reject(context.Background(), "adm", "b"); err != nil {
		t.Fatal(err)
	}
	if _, err := seed.Approve(context.Background(), "adm", "c"); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]string{
		"/admin/organizer-requests":                 "a",
		"/admin/organizer-requests?status=pending":  "a",
		"/admin/organizer-requests?status=rejected": "b",
		"/admin/organizer-requests?status=approved": "c",
	} {
		rec := e.do(hAdmin("adm"), "GET", path, nil)
		hWant(t, rec, 200, "")
		page := hDecode[listResponse](t, rec)
		if len(page.Items) != 1 || page.Items[0].UserID != want {
			t.Fatalf("%s: got %+v want %s", path, page.Items, want)
		}
		if page.NextCursor != nil {
			t.Fatalf("%s: unexpected cursor", path)
		}
	}
	// empty list serialises as [] and null cursor
	rec := hNewEnv(t).do(hAdmin("adm"), "GET", "/admin/organizer-requests", nil)
	if !strings.Contains(rec.Body.String(), `"items":[]`) || !strings.Contains(rec.Body.String(), `"nextCursor":null`) {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestHandlerListPaging(t *testing.T) { // AC-7
	e := hNewEnv(t)
	seed := hSteppingSeed(e.mem)
	for _, u := range []string{"a", "b", "c", "d", "e"} {
		if _, err := seed.Create(context.Background(), u, validIn); err != nil {
			t.Fatal(err)
		}
	}
	var got []string
	path := "/admin/organizer-requests?limit=2"
	for i := 0; i < 5; i++ {
		rec := e.do(hAdmin("adm"), "GET", path, nil)
		hWant(t, rec, 200, "")
		page := hDecode[listResponse](t, rec)
		for _, r := range page.Items {
			got = append(got, r.UserID)
		}
		if page.NextCursor == nil {
			break
		}
		path = "/admin/organizer-requests?limit=2&cursor=" + *page.NextCursor
	}
	if strings.Join(got, "") != "abcde" {
		t.Fatalf("order = %v", got)
	}
}

func TestHandlerListBadParams(t *testing.T) { // AC-7
	e := hNewEnv(t)
	for _, q := range []string{"status=bogus", "limit=0", "limit=101", "limit=abc", "limit=-1", "cursor=!!!", "cursor=e30"} {
		hWant(t, e.do(hAdmin("adm"), "GET", "/admin/organizer-requests?"+q, nil), 400, "VALIDATION_ERROR")
	}
}

func TestHandlerApprove(t *testing.T) { // AC-8
	e := hNewEnv(t)
	e.hSeed("u1")
	rec := e.do(hAdmin("adm1"), "POST", "/admin/organizer-requests/u1/approve", nil)
	hWant(t, rec, 200, "")
	got := hDecode[Request](t, rec)
	if got.Status != "approved" || got.DecidedBy == nil || *got.DecidedBy != "adm1" || got.DecidedAt == nil {
		t.Fatalf("got %+v", got)
	}
	if len(e.groups.calls) != 1 || e.groups.calls[0] != "u1" {
		t.Fatalf("adder calls = %v", e.groups.calls)
	}
	if e.hStatus("u1") != "approved" {
		t.Fatal("not approved in store")
	}
}

func TestHandlerReject(t *testing.T) { // AC-9
	e := hNewEnv(t)
	e.hSeed("u1")
	rec := e.do(hAdmin("adm1"), "POST", "/admin/organizer-requests/u1/reject", nil)
	hWant(t, rec, 200, "")
	got := hDecode[Request](t, rec)
	if got.Status != "rejected" || got.DecidedBy == nil || *got.DecidedBy != "adm1" {
		t.Fatalf("got %+v", got)
	}
	if e.groups.count() != 0 {
		t.Fatal("adder called on reject")
	}
}

func TestHandlerDecideErrors(t *testing.T) { // AC-10
	e := hNewEnv(t)
	hWant(t, e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/ghost/approve", nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")
	hWant(t, e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/ghost/reject", nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")
	e.hSeedStatus("done", StatusRejected)
	for _, a := range []string{"approve", "reject"} {
		hWant(t, e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/done/"+a, nil), 409, "REQUEST_NOT_PENDING")
	}
	if e.groups.count() != 0 {
		t.Fatal("adder called")
	}
	// bad path values never reach the store
	e2 := hNewEnv(t)
	for _, id := range []string{"a%23b", "%23", "a%00b", "a%0Ab", strings.Repeat("x", 129)} {
		for _, a := range []string{"approve", "reject"} {
			hWant(t, e2.do(hAdmin("adm"), "POST", "/admin/organizer-requests/"+id+"/"+a, nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")
		}
	}
	e2.hAssertUntouched()
}

func TestHandlerApproveCognitoFailures(t *testing.T) { // AC-11
	e := hNewEnv(t)
	e.hSeed("u1")
	e.groups.err = errors.New("secret AWS detail arn:aws:cognito")
	rec := e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/u1/approve", nil)
	hWant(t, rec, 500, "INTERNAL")
	if strings.Contains(rec.Body.String(), "secret") || strings.Contains(rec.Body.String(), "arn:") {
		t.Fatalf("leak: %s", rec.Body.String())
	}
	if e.hStatus("u1") != "pending" {
		t.Fatal("request not pending after cognito failure")
	}
	e.groups.err = cognito.ErrUserNotFound
	hWant(t, e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/u1/approve", nil), 404, "USER_NOT_FOUND")
	if e.hStatus("u1") != "pending" {
		t.Fatal("request not pending after user not found")
	}
	e.groups.err = nil
	hWant(t, e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/u1/approve", nil), 200, "")
}

type hRoute struct{ method, path string }

var hUserRoutes = []hRoute{{"POST", "/organizer-requests"}, {"GET", "/me/organizer-request"}}
var hAdminRoutes = []hRoute{
	{"GET", "/admin/organizer-requests"},
	{"POST", "/admin/organizer-requests/u1/approve"},
	{"POST", "/admin/organizer-requests/u1/reject"},
}

func TestHandlerUnauthenticated(t *testing.T) { // AC-12
	e := hNewEnv(t)
	for _, r := range append(append([]hRoute{}, hUserRoutes...), hAdminRoutes...) {
		hWant(t, e.do(nil, r.method, r.path, hBody()), 401, "UNAUTHORIZED")
		hWant(t, e.do(&auth.Claims{Issuer: hIssUser}, r.method, r.path, hBody()), 401, "UNAUTHORIZED")
		hWant(t, e.do(&auth.Claims{Issuer: hIssAdmin}, r.method, r.path, hBody()), 401, "UNAUTHORIZED")
	}
	e.hAssertUntouched()
}

func TestHandlerRoleMatrix(t *testing.T) { // AC-13
	e := hNewEnv(t)
	for _, r := range hUserRoutes {
		for _, c := range []*auth.Claims{hAdmin("x"), hOther("x")} {
			hWant(t, e.do(c, r.method, r.path, "not json"), 403, "FORBIDDEN")
		}
	}
	for _, r := range hAdminRoutes {
		for _, c := range []*auth.Claims{hViewer("x"), hCreator("x"), hOther("x")} {
			hWant(t, e.do(c, r.method, r.path, "not json"), 403, "FORBIDDEN")
		}
	}
	e.hAssertUntouched()
}

func TestHandlerNoCrossUserAccess(t *testing.T) { // AC-14
	e := hNewEnv(t)
	e.hSeed("victim")
	e.hSeed("other")
	// caller has no request of their own: must not see anyone else's
	hWant(t, e.do(hViewer("me"), "GET", "/me/organizer-request", nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")
	// query params cannot redirect the lookup
	hWant(t, e.do(hViewer("me"), "GET", "/me/organizer-request?userId=victim", nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")
	// create always targets the token sub
	b := hBody()
	b["userId"] = "victim"
	hWant(t, e.do(hViewer("me"), "POST", "/organizer-requests", b), 201, "")
	if got := hDecode[Request](t, e.do(hViewer("victim"), "GET", "/me/organizer-request", nil)); got.UserID != "victim" || got.DisplayName != "DJ Test" {
		t.Fatalf("got %+v", got)
	}
}

func TestHandlerStoreAccessPatterns(t *testing.T) { // AC-15
	e := hNewEnv(t)
	e.do(hViewer("u1"), "POST", "/organizer-requests", hBody())
	e.do(hViewer("u1"), "GET", "/me/organizer-request", nil)
	e.do(hAdmin("adm"), "GET", "/admin/organizer-requests", nil)
	e.do(hAdmin("adm"), "POST", "/admin/organizer-requests/u1/approve", nil)
	e.do(hAdmin("adm"), "GET", "/admin/organizer-requests?status=approved", nil)
	for _, c := range e.store.calls {
		switch c {
		case "GetItem", "PutItem", "UpdateItem", "Query":
		default:
			t.Fatalf("unexpected store call %s in %v", c, e.store.calls)
		}
	}
	if e.store.count() == 0 {
		t.Fatal("no store calls recorded")
	}
}

func TestHandlerStoreErrorIsGeneric(t *testing.T) {
	e := hNewEnv(t)
	e.store.fail = errors.New("dynamodb secret table arn:aws:dynamodb")
	for _, r := range []struct {
		c *auth.Claims
		hRoute
	}{
		{hViewer("u1"), hRoute{"POST", "/organizer-requests"}},
		{hViewer("u1"), hRoute{"GET", "/me/organizer-request"}},
		{hAdmin("adm"), hRoute{"GET", "/admin/organizer-requests"}},
		{hAdmin("adm"), hRoute{"POST", "/admin/organizer-requests/u1/approve"}},
	} {
		rec := e.do(r.c, r.method, r.path, hBody())
		hWant(t, rec, 500, "INTERNAL")
		if strings.Contains(rec.Body.String(), "secret") || strings.Contains(rec.Body.String(), "arn:") {
			t.Fatalf("leak: %s", rec.Body.String())
		}
	}
}
