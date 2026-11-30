package profile

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/ddb"
)

const (
	adminPool = "eu-central-1_ADMIN"
	userIss   = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_USERS"
	adminIss  = "https://cognito-idp.eu-central-1.amazonaws.com/" + adminPool
)

func newMux(db ddb.Store, adminPoolID string) *http.ServeMux {
	mux := http.NewServeMux()
	Register(mux, db, adminPoolID)
	return mux
}

func post(mux http.Handler, claims *auth.Claims, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/users", strings.NewReader(body))
	if claims != nil {
		req = auth.WithClaims(req, *claims)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func errCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var e struct{ Error struct{ Code string } }
	if err := json.Unmarshal(rec.Body.Bytes(), &e); err != nil {
		t.Fatalf("invalid error body %q: %v", rec.Body, err)
	}
	return e.Error.Code
}

func stored(t *testing.T, db ddb.Store, sub string) ddb.Item {
	t.Helper()
	it, err := db.GetItem(context.Background(), "USER#"+sub, "PROFILE")
	if err != nil {
		t.Fatalf("GetItem: %v", err)
	}
	return it
}

func user(sub string) *auth.Claims {
	return &auth.Claims{Sub: sub, Issuer: userIss, Groups: []string{"viewer"}}
}

// AC-1
func TestCreate_Success(t *testing.T) {
	db := ddb.NewMemory()
	rec := post(newMux(db, adminPool), user("u1"), `{"firstName":"Ada","lastName":"Lovelace"}`)
	if rec.Code != 201 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("Content-Type %q", ct)
	}
	var p Profile
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	if p.ID != "u1" || p.FirstName != "Ada" || p.LastName != "Lovelace" || p.CreatedAt == "" || p.UpdatedAt != p.CreatedAt {
		t.Fatalf("body %+v", p)
	}
	it := stored(t, db, "u1")
	if str(it, "firstName") != "Ada" || str(it, "lastName") != "Lovelace" || str(it, "createdAt") != p.CreatedAt {
		t.Fatalf("item %v", it)
	}
}

// AC-2
func TestCreate_Idempotent(t *testing.T) {
	db := ddb.NewMemory()
	mux := newMux(db, "")
	first := post(mux, user("u1"), `{"firstName":"Ada","lastName":"Lovelace"}`)
	second := post(mux, user("u1"), `{"firstName":"Grace","lastName":"Hopper"}`)
	if second.Code != 200 {
		t.Fatalf("status %d: %s", second.Code, second.Body)
	}
	if first.Body.String() != second.Body.String() {
		t.Fatalf("second body %s differs from first %s", second.Body, first.Body)
	}
	if str(stored(t, db, "u1"), "firstName") != "Ada" {
		t.Fatal("existing profile was overwritten")
	}
}

// AC-2
func TestCreate_ConcurrentOnly1Created(t *testing.T) {
	mux := newMux(ddb.NewMemory(), "")
	var created, ok atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 30; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := post(mux, user("u1"), `{"firstName":"Ada","lastName":"Lovelace"}`)
			switch rec.Code {
			case 201:
				created.Add(1)
			case 200:
				ok.Add(1)
			default:
				t.Errorf("status %d", rec.Code)
			}
		}()
	}
	wg.Wait()
	if created.Load() != 1 || ok.Load() != 29 {
		t.Fatalf("201=%d 200=%d", created.Load(), ok.Load())
	}
}

// AC-3
func TestCreate_IgnoresIdentityFieldsInBody(t *testing.T) {
	db := ddb.NewMemory()
	body := `{"firstName":"Ada","lastName":"Lovelace","id":"evil","sub":"evil","email":"x@y.z","role":"admin"}`
	rec := post(newMux(db, ""), user("u1"), body)
	if rec.Code != 201 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var p Profile
	_ = json.Unmarshal(rec.Body.Bytes(), &p)
	if p.ID != "u1" {
		t.Fatalf("id %q", p.ID)
	}
	if _, err := db.GetItem(context.Background(), "USER#evil", "PROFILE"); err != ddb.ErrNotFound {
		t.Fatalf("evil item: %v", err)
	}
	it := stored(t, db, "u1")
	for _, k := range []string{"id", "sub", "email", "role"} {
		if _, has := it[k]; has {
			t.Errorf("attribute %q stored", k)
		}
	}
	if len(it) != 6 {
		t.Errorf("item has %d attributes, want 6: %v", len(it), it)
	}
}

// AC-4
func TestCreate_Validation(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{"empty body", ``},
		{"invalid json", `{"firstName":`},
		{"not an object", `[]`},
		{"missing firstName", `{"lastName":"B"}`},
		{"missing lastName", `{"firstName":"A"}`},
		{"empty firstName", `{"firstName":"","lastName":"B"}`},
		{"whitespace lastName", `{"firstName":"A","lastName":"   "}`},
		{"51 runes", `{"firstName":"` + strings.Repeat("a", 51) + `","lastName":"B"}`},
		{"51 multibyte runes", `{"firstName":"A","lastName":"` + strings.Repeat("ä", 51) + `"}`},
		{"control char", `{"firstName":"A\u0007","lastName":"B"}`},
		{"newline inside", `{"firstName":"A\nB","lastName":"C"}`},
		{"wrong type", `{"firstName":1,"lastName":"B"}`},
		{"oversized body", `{"firstName":"A","lastName":"B","pad":"` + strings.Repeat("x", 2000) + `"}`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			db := ddb.NewMemory()
			rec := post(newMux(db, ""), user("u1"), tc.body)
			if rec.Code != 400 || errCode(t, rec) != "VALIDATION_ERROR" {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			if _, err := db.GetItem(context.Background(), "USER#u1", "PROFILE"); err != ddb.ErrNotFound {
				t.Fatalf("store touched: %v", err)
			}
		})
	}
}

// AC-4
func TestCreate_TrimAndLimits(t *testing.T) {
	db := ddb.NewMemory()
	max := strings.Repeat("ä", 50)
	body, _ := json.Marshal(map[string]string{"firstName": "  Ada \t", "lastName": max})
	rec := post(newMux(db, ""), user("u1"), string(body))
	if rec.Code != 201 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	it := stored(t, db, "u1")
	if str(it, "firstName") != "Ada" || str(it, "lastName") != max {
		t.Fatalf("item %v", it)
	}
}

// AC-7
func TestCreate_Unauthenticated(t *testing.T) {
	tests := []struct {
		name   string
		claims *auth.Claims
	}{
		{"no header", nil},
		{"no sub", &auth.Claims{Issuer: userIss}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			db := ddb.NewMemory()
			rec := post(newMux(db, adminPool), tc.claims, `{"firstName":"A","lastName":"B"}`)
			if rec.Code != 401 || errCode(t, rec) != "UNAUTHORIZED" {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
		})
	}
}

// AC-8
func TestCreate_AdminIssuer(t *testing.T) {
	tests := []struct {
		name        string
		adminPoolID string
		status      int
	}{
		{"admin pool configured", adminPool, 403},
		{"check disabled when empty", "", 201},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			db := ddb.NewMemory()
			rec := post(newMux(db, tc.adminPoolID), &auth.Claims{Sub: "a1", Issuer: adminIss}, `{"firstName":"A","lastName":"B"}`)
			if rec.Code != tc.status {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			_, err := db.GetItem(context.Background(), "USER#a1", "PROFILE")
			if tc.status == 403 {
				if errCode(t, rec) != "FORBIDDEN" || err != ddb.ErrNotFound {
					t.Fatalf("code %q err %v", errCode(t, rec), err)
				}
			}
		})
	}
}

type errStore struct{ ddb.Store }

func (errStore) PutItem(context.Context, ddb.Item, ddb.PutOptions) error {
	return context.DeadlineExceeded
}

// Internal errors do not leak details.
func TestCreate_InternalError(t *testing.T) {
	rec := post(newMux(errStore{ddb.NewMemory()}, ""), user("u1"), `{"firstName":"A","lastName":"B"}`)
	if rec.Code != 500 || errCode(t, rec) != "INTERNAL" {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), "deadline") {
		t.Fatalf("leaked: %s", rec.Body)
	}
}

func get(mux http.Handler, claims *auth.Claims, path string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if claims != nil {
		req = auth.WithClaims(req, *claims)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

// AC-5
func TestGet_Success(t *testing.T) {
	db := ddb.NewMemory()
	mux := newMux(db, adminPool)
	created := post(mux, user("u1"), `{"firstName":"Ada","lastName":"Lovelace"}`)
	rec := get(mux, user("u1"), "/me/profile")
	if rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("Content-Type %q", ct)
	}
	var p Profile
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	if p.ID != "u1" || p.FirstName != "Ada" || p.LastName != "Lovelace" || p.CreatedAt == "" {
		t.Fatalf("body %+v", p)
	}
	if rec.Body.String() != created.Body.String() {
		t.Fatalf("got %s, want %s", rec.Body, created.Body)
	}
}

// AC-6
func TestGet_NotFound(t *testing.T) {
	rec := get(newMux(ddb.NewMemory(), adminPool), user("u1"), "/me/profile")
	if rec.Code != 404 || errCode(t, rec) != "PROFILE_NOT_FOUND" {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
}

// AC-7
func TestGet_Unauthenticated(t *testing.T) {
	tests := []struct {
		name   string
		claims *auth.Claims
	}{
		{"no header", nil},
		{"no sub", &auth.Claims{Issuer: userIss}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := get(newMux(ddb.NewMemory(), adminPool), tc.claims, "/me/profile")
			if rec.Code != 401 || errCode(t, rec) != "UNAUTHORIZED" {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
		})
	}
}

// AC-8
func TestGet_AdminIssuer(t *testing.T) {
	tests := []struct {
		name        string
		adminPoolID string
		status      int
		code        string
	}{
		{"admin pool configured", adminPool, 403, "FORBIDDEN"},
		{"check disabled when empty", "", 404, "PROFILE_NOT_FOUND"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := get(newMux(ddb.NewMemory(), tc.adminPoolID), &auth.Claims{Sub: "a1", Issuer: adminIss}, "/me/profile")
			if rec.Code != tc.status || errCode(t, rec) != tc.code {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
		})
	}
}

// AC-9
func TestGet_Isolation(t *testing.T) {
	mux := newMux(ddb.NewMemory(), adminPool)
	post(mux, user("A"), `{"firstName":"Alice","lastName":"Anders"}`)
	post(mux, user("B"), `{"firstName":"Bob","lastName":"Berg"}`)

	rec := get(mux, user("A"), "/me/profile")
	var p Profile
	_ = json.Unmarshal(rec.Body.Bytes(), &p)
	if rec.Code != 200 || p.ID != "A" || p.FirstName != "Alice" || strings.Contains(rec.Body.String(), "Bob") {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}

	// No route reads another user's profile; query parameters are ignored.
	rec = get(mux, user("A"), "/me/profile?id=B")
	_ = json.Unmarshal(rec.Body.Bytes(), &p)
	if p.ID != "A" || strings.Contains(rec.Body.String(), "Bob") {
		t.Fatalf("query id honoured: %s", rec.Body)
	}
	for _, path := range []string{"/users/B", "/users/B/profile", "/profile/B"} {
		rec = get(mux, user("A"), path)
		if rec.Code != 404 && rec.Code != 405 {
			t.Errorf("%s: status %d", path, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "Bob") {
			t.Errorf("%s leaked B: %s", path, rec.Body)
		}
	}
}

// AC-10 (store side): only GetItem/PutItem are used, never Scan or Query.
type recordingStore struct {
	ddb.Store
	mu    sync.Mutex
	calls []string
}

func (r *recordingStore) record(name string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.calls = append(r.calls, name)
}

func (r *recordingStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	r.record("GetItem")
	return r.Store.GetItem(ctx, pk, sk)
}

func (r *recordingStore) PutItem(ctx context.Context, it ddb.Item, o ddb.PutOptions) error {
	r.record("PutItem")
	return r.Store.PutItem(ctx, it, o)
}

func (r *recordingStore) UpdateItem(ctx context.Context, pk, sk string, in ddb.UpdateInput) (ddb.Item, error) {
	r.record("UpdateItem")
	return r.Store.UpdateItem(ctx, pk, sk, in)
}

func (r *recordingStore) DeleteItem(ctx context.Context, pk, sk string, o ddb.DeleteOptions) error {
	r.record("DeleteItem")
	return r.Store.DeleteItem(ctx, pk, sk, o)
}

func (r *recordingStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	r.record("Query")
	return r.Store.Query(ctx, in)
}

func TestOnlyGetItemPutItemUsed(t *testing.T) {
	rs := &recordingStore{Store: ddb.NewMemory()}
	mux := newMux(rs, adminPool)
	body := `{"firstName":"Ada","lastName":"Lovelace"}`
	get(mux, user("u1"), "/me/profile") // 404
	post(mux, user("u1"), body)         // create
	post(mux, user("u1"), body)         // idempotent
	get(mux, user("u1"), "/me/profile") // 200
	if len(rs.calls) == 0 {
		t.Fatal("no store calls recorded")
	}
	for _, c := range rs.calls {
		if c != "GetItem" && c != "PutItem" {
			t.Errorf("unexpected store call %s (all: %v)", c, rs.calls)
		}
	}
}

// Internal errors on GET do not leak details.
type getErrStore struct{ ddb.Store }

func (getErrStore) GetItem(context.Context, string, string) (ddb.Item, error) {
	return nil, context.DeadlineExceeded
}

func TestGet_InternalError(t *testing.T) {
	rec := get(newMux(getErrStore{ddb.NewMemory()}, ""), user("u1"), "/me/profile")
	if rec.Code != 500 || errCode(t, rec) != "INTERNAL" || strings.Contains(rec.Body.String(), "deadline") {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
}
