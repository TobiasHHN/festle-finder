package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/config"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/logging"
	"partyfinder/backend/internal/platform/s3post"
)

func newTestHandler(extra ...func(*http.ServeMux)) http.Handler {
	return newHandler(logging.NewLogger(&bytes.Buffer{}), ddb.NewMemory(), &fakeAdder{}, "eu-central-1_USER", "", fakePresigner{}, fakeDeleter{}, extra...)
}

func do(h http.Handler, method, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func assertJSONError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d (%s)", rec.Code, status, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("content-type = %q", ct)
	}
	var body struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body not JSON: %v: %s", err, rec.Body)
	}
	if body.Error.Code != code {
		t.Fatalf("code = %q, want %q (%s)", body.Error.Code, code, rec.Body)
	}
}

func TestHealth(t *testing.T) {
	rec := do(newTestHandler(), http.MethodGet, "/health")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
}

func TestNotFound(t *testing.T) {
	assertJSONError(t, do(newTestHandler(), http.MethodGet, "/nope"), 404, "NOT_FOUND")
}

func TestMethodNotAllowed(t *testing.T) {
	rec := do(newTestHandler(), http.MethodPost, "/health")
	assertJSONError(t, rec, 405, "METHOD_NOT_ALLOWED")
	if !strings.Contains(rec.Header().Get("Allow"), "GET") {
		t.Fatalf("Allow = %q", rec.Header().Get("Allow"))
	}
}

func TestPreflightOptionsReturns204(t *testing.T) {
	h := newTestHandler()
	for _, path := range []string{"/me", "/admin/requests", "/events/abc"} {
		rec := do(h, http.MethodOptions, path)
		if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
			t.Fatalf("OPTIONS %s: status = %d body = %q", path, rec.Code, rec.Body)
		}
	}
	assertJSONError(t, do(h, http.MethodPatch, "/health"), 405, "METHOD_NOT_ALLOWED")
	if rec := do(h, http.MethodGet, "/health"); rec.Code != http.StatusOK {
		t.Fatalf("GET /health status = %d", rec.Code)
	}
}

func TestPanicReturns500(t *testing.T) {
	h := newTestHandler(func(m *http.ServeMux) {
		m.HandleFunc("GET /boom", func(http.ResponseWriter, *http.Request) { panic("boom") })
	})
	assertJSONError(t, do(h, http.MethodGet, "/boom"), 500, "INTERNAL")
}

func TestListenAddr(t *testing.T) {
	for _, tt := range []struct{ host, port, want string }{
		{"", "8080", ":8080"},
		{"127.0.0.1", "8080", "127.0.0.1:8080"},
	} {
		if got := listenAddr(config.Config{ListenHost: tt.host, Port: tt.port}); got != tt.want {
			t.Errorf("listenAddr(%q, %q) = %q, want %q", tt.host, tt.port, got, tt.want)
		}
	}
}

func TestRunConfigErrorDoesNotListen(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	env := map[string]string{"PORT": "0"} // TABLE_NAME missing
	err = run(context.Background(), func(k string) string { return env[k] }, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "TABLE_NAME") {
		t.Fatalf("err = %v", err)
	}
}

// withCognitoClaims builds a request carrying the API Gateway context header
// with an e-mail claim, plus a bearer token that must never be logged.
func withCognitoClaims(method, path, body, sub, email string) *http.Request {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	ctxJSON, _ := json.Marshal(map[string]any{
		"authorizer": map[string]any{"jwt": map[string]any{"claims": map[string]any{
			"sub": sub, "email": email, "iss": "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_USER",
		}}},
	})
	req.Header.Set("x-amzn-request-context", string(ctxJSON))
	req.Header.Set("Authorization", "Bearer "+testToken)
	return req
}

const testToken = "eyJhbGciOiJSUzI1NiJ9.secret-token-payload.sig"

func TestProfileRoundTrip(t *testing.T) {
	h := newTestHandler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, withCognitoClaims(http.MethodPost, "/users", `{"firstName":"Anna","lastName":"Beispiel"}`, "sub-1", "anna@example.com"))
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /users = %d (%s)", rec.Code, rec.Body)
	}
	created := rec.Body.String()

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, withCognitoClaims(http.MethodGet, "/me/profile", "", "sub-1", "anna@example.com"))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /me/profile = %d (%s)", rec.Code, rec.Body)
	}
	var a, b map[string]any
	if err := json.Unmarshal([]byte(created), &a); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &b); err != nil {
		t.Fatal(err)
	}
	if a["firstName"] != "Anna" || a["lastName"] != "Beispiel" || !equalJSON(a, b) {
		t.Fatalf("POST %v != GET %v", a, b)
	}

	// GET /me is still routed alongside GET /me/profile.
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, withCognitoClaims(http.MethodGet, "/me", "", "sub-1", "anna@example.com"))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /me = %d (%s)", rec.Code, rec.Body)
	}
}

func equalJSON(a, b map[string]any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

// AC-10: request logs carry userId but no names, e-mail or token.
func TestProfileRequestLogHasNoPII(t *testing.T) {
	var logs bytes.Buffer
	h := newHandler(logging.NewLogger(&logs), ddb.NewMemory(), &fakeAdder{}, "eu-central-1_USER", "", fakePresigner{}, fakeDeleter{})
	h.ServeHTTP(httptest.NewRecorder(), withCognitoClaims(http.MethodPost, "/users", `{"firstName":"Anna","lastName":"Beispiel"}`, "sub-42", "anna@example.com"))
	h.ServeHTTP(httptest.NewRecorder(), withCognitoClaims(http.MethodGet, "/me/profile", "", "sub-42", "anna@example.com"))

	out := logs.String()
	if n := strings.Count(strings.TrimSpace(out), "\n") + 1; n != 2 {
		t.Fatalf("log lines = %d, want 2: %s", n, out)
	}
	for _, secret := range []string{"Anna", "Beispiel", "anna@example.com", testToken, "secret-token-payload"} {
		if strings.Contains(out, secret) {
			t.Errorf("log contains %q: %s", secret, out)
		}
	}
	if !strings.Contains(out, `"userId":"sub-42"`) {
		t.Errorf("log lacks userId: %s", out)
	}
}

// AC-8..AC-10: GET /admin/me is routed and admin-only.
func TestAdminMeRouted(t *testing.T) {
	const adminIss = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_ADMIN"
	h := newHandler(logging.NewLogger(&bytes.Buffer{}), ddb.NewMemory(), &fakeAdder{}, "eu-central-1_USER", "eu-central-1_ADMIN", fakePresigner{}, fakeDeleter{})

	assertJSONError(t, do(h, http.MethodGet, "/admin/me"), 401, "UNAUTHORIZED")

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, auth.WithClaims(httptest.NewRequest(http.MethodGet, "/admin/me", nil), auth.Claims{Sub: "a1", Issuer: adminIss}))
	if rec.Code != http.StatusOK {
		t.Fatalf("admin = %d (%s)", rec.Code, rec.Body)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, auth.WithClaims(httptest.NewRequest(http.MethodGet, "/admin/me", nil), auth.Claims{Sub: "u1", Issuer: "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_USER"}))
	assertJSONError(t, rec, 403, "FORBIDDEN")
}

const userIss = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_USER"

func creatorReq(method, path string, body any) *http.Request {
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, rd)
	req.Header.Set("Content-Type", "application/json")
	return auth.WithClaims(req, auth.Claims{Sub: "creator-1", Issuer: userIss, Groups: []string{"creator"}})
}

func eventBody(title string) map[string]any {
	return map[string]any{
		"title": title, "description": "SecretDescriptionXyz", "type": "party",
		"startsAt": time.Now().UTC().Add(30 * 24 * time.Hour).Format(time.RFC3339),
		"address":  map[string]any{"street": "SecretStreetXyz 1", "zip": "70173", "city": "SecretCityXyz", "country": "DE"},
		"location": map[string]any{"lat": 47.6503, "lng": 9.4797},
	}
}

func listMyEvents(t *testing.T, h http.Handler) []map[string]any {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodGet, "/me/events", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /me/events = %d (%s)", rec.Code, rec.Body)
	}
	var out struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out.Items
}

// AC-15, AC-16: event routes are wired; round trip create/list/update/delete,
// no PII in request logs, unrouted GET /events/{id} falls back to JSON 404.
func TestEventRoundTripRoutedAndLogsNoPII(t *testing.T) {
	var logs bytes.Buffer
	h := newHandler(logging.NewLogger(&logs), ddb.NewMemory(), &fakeAdder{}, "eu-central-1_USER", "", fakePresigner{}, fakeDeleter{})

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodPost, "/events", eventBody("SecretTitleXyz")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /events = %d (%s)", rec.Code, rec.Body)
	}
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil || created.ID == "" {
		t.Fatalf("created = %s (%v)", rec.Body, err)
	}

	items := listMyEvents(t, h)
	if len(items) != 1 || items[0]["id"] != created.ID {
		t.Fatalf("GET /me/events = %v, want the created event", items)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodPut, "/events/"+created.ID, eventBody("SecretTitleXyz2")))
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT /events/{id} = %d (%s)", rec.Code, rec.Body)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodDelete, "/events/"+created.ID, nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE /events/{id} = %d (%s)", rec.Code, rec.Body)
	}

	if items := listMyEvents(t, h); len(items) != 0 {
		t.Fatalf("GET /me/events after delete = %v, want empty", items)
	}

	out := logs.String()
	if out == "" {
		t.Fatal("no request logs captured")
	}
	for _, secret := range []string{"SecretTitleXyz", "SecretDescriptionXyz", "SecretStreetXyz", "SecretCityXyz"} {
		if strings.Contains(out, secret) {
			t.Errorf("log contains %q: %s", secret, out)
		}
	}
}

func TestEventRoutesAuthAndFallback(t *testing.T) {
	h := newTestHandler()

	// No claims: 401 JSON from the event handler.
	req := httptest.NewRequest(http.MethodPut, "/events/abc", strings.NewReader("{}"))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	assertJSONError(t, rec, 401, "UNAUTHORIZED")

	// GET /events/{id} is the public details route (feature 006): no claims
	// needed; an invalid id is 400, an unknown valid ULID is 404.
	rec = do(h, http.MethodGet, "/events/abc")
	assertJSONError(t, rec, 400, "VALIDATION_ERROR")
	rec = do(h, http.MethodGet, "/events/01ARZ3NDEKTSV4RRFFQ69G5FAV")
	assertJSONError(t, rec, 404, "EVENT_NOT_FOUND")
}

type fakeAdder struct {
	mu    sync.Mutex
	calls []string
}

func (f *fakeAdder) AddToCreator(_ context.Context, username string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, username)
	return nil
}

const adminIssuer = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_ADMIN"

func orgReq(method, path string, body any, sub, iss string) *http.Request {
	rd := bytes.NewReader(nil)
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, rd)
	req.Header.Set("Content-Type", "application/json")
	return auth.WithClaims(req, auth.Claims{Sub: sub, Issuer: iss})
}

// AC-15, AC-17: organizer-request routes are wired; full flow through
// newHandler, and request logs carry none of the submitted values.
func TestOrganizerRequestFlowRoutedAndLogsNoPII(t *testing.T) {
	var logs bytes.Buffer
	adder := &fakeAdder{}
	h := newHandler(logging.NewLogger(&logs), ddb.NewMemory(), adder, "eu-central-1_USER", "eu-central-1_ADMIN", fakePresigner{}, fakeDeleter{})

	serve := func(req *http.Request, want int) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s = %d, want %d (%s)", req.Method, req.URL.Path, rec.Code, want, rec.Body)
		}
		return rec
	}
	status := func(rec *httptest.ResponseRecorder) string {
		var m map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
			t.Fatal(err)
		}
		s, _ := m["status"].(string)
		return s
	}

	serve(orgReq(http.MethodPost, "/organizer-requests", map[string]any{
		"displayName": "SecretDisplayXyz", "contact": "secretcontactxyz@example.com", "note": "SecretNoteXyz",
	}, "viewer-1", userIss), http.StatusCreated)

	if s := status(serve(orgReq(http.MethodGet, "/me/organizer-request", nil, "viewer-1", userIss), http.StatusOK)); s != "pending" {
		t.Fatalf("status = %q, want pending", s)
	}

	rec := serve(orgReq(http.MethodGet, "/admin/organizer-requests", nil, "admin-1", adminIssuer), http.StatusOK)
	if !strings.Contains(rec.Body.String(), `"viewer-1"`) {
		t.Fatalf("admin list lacks user: %s", rec.Body)
	}

	rec = serve(orgReq(http.MethodPost, "/admin/organizer-requests/viewer-1/approve", nil, "admin-1", adminIssuer), http.StatusOK)
	if s := status(rec); s != "approved" {
		t.Fatalf("approve status = %q (%s)", s, rec.Body)
	}
	if len(adder.calls) != 1 || adder.calls[0] != "viewer-1" {
		t.Fatalf("AddToCreator calls = %v, want [viewer-1]", adder.calls)
	}

	if s := status(serve(orgReq(http.MethodGet, "/me/organizer-request", nil, "viewer-1", userIss), http.StatusOK)); s != "approved" {
		t.Fatalf("status = %q, want approved", s)
	}

	out := logs.String()
	if out == "" {
		t.Fatal("no request logs captured")
	}
	for _, secret := range []string{"SecretDisplayXyz", "secretcontactxyz@example.com", "SecretNoteXyz"} {
		if strings.Contains(out, secret) {
			t.Errorf("log contains %q: %s", secret, out)
		}
	}
}

type fakePresigner struct{}

func (fakePresigner) Presign(_ context.Context, key, _ string, _ int64) (s3post.Form, error) {
	return s3post.Form{URL: "https://bucket.s3.example/", Fields: map[string]string{"key": key}, ExpiresAt: time.Unix(1700000000, 0)}, nil
}

type fakeDeleter struct{}

func (fakeDeleter) Delete(context.Context, string) error { return nil }

func TestUploadsRouted(t *testing.T) {
	h := newTestHandler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodPost, "/uploads", map[string]any{"contentType": "image/png", "size": 1000}))
	if rec.Code != 200 {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body)
	}
	var out struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || !strings.HasPrefix(out.Key, "images/creator-1/") {
		t.Fatalf("body = %s (%v)", rec.Body, err)
	}
}

func TestUploadsWithoutBucketReturns500ButServerHealthy(t *testing.T) {
	p := s3post.NewPresigner("", "", nil, time.Now, 5*time.Minute)
	h := newHandler(logging.NewLogger(&bytes.Buffer{}), ddb.NewMemory(), &fakeAdder{}, "eu-central-1_USER", "", p, fakeDeleter{})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodPost, "/uploads", map[string]any{"contentType": "image/png", "size": 1000}))
	assertJSONError(t, rec, 500, "INTERNAL")
	if rec := do(h, http.MethodGet, "/health"); rec.Code != 200 {
		t.Fatalf("health = %d", rec.Code)
	}
}

// AC-7, AC-11: DELETE /admin/events/{id} is routed, admin-only, and logs one
// request line with eventId and no event body fields.
func TestAdminEventDeleteRoutedAndLogged(t *testing.T) {
	var logs bytes.Buffer
	h := newHandler(logging.NewLogger(&logs), ddb.NewMemory(), &fakeAdder{}, "eu-central-1_USER", "eu-central-1_ADMIN", fakePresigner{}, fakeDeleter{})

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodPost, "/events", eventBody("SecretTitleXyz")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /events = %d (%s)", rec.Code, rec.Body)
	}
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil || created.ID == "" {
		t.Fatalf("created = %s (%v)", rec.Body, err)
	}

	// AC-7: a User Pool token (creator) is rejected.
	logs.Reset()
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, creatorReq(http.MethodDelete, "/admin/events/"+created.ID, nil))
	assertJSONError(t, rec, 403, "FORBIDDEN")

	// AC-11: admin delete succeeds and logs exactly one line.
	logs.Reset()
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, orgReq(http.MethodDelete, "/admin/events/"+created.ID, nil, "admin-1", adminIssuer))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE /admin/events/{id} = %d (%s)", rec.Code, rec.Body)
	}
	out := strings.TrimSpace(logs.String())
	if strings.Count(out, "\n") != 0 || out == "" {
		t.Fatalf("want exactly one log line, got: %q", out)
	}
	var line map[string]any
	if err := json.Unmarshal([]byte(out), &line); err != nil {
		t.Fatalf("log not JSON: %v: %s", err, out)
	}
	if line["route"] != "DELETE /admin/events/{id}" || line["status"] != float64(204) ||
		line["userId"] != "admin-1" || line["eventId"] != created.ID {
		t.Errorf("unexpected log fields: %s", out)
	}
	for _, k := range []string{"requestId", "latencyMs"} {
		if _, ok := line[k]; !ok {
			t.Errorf("log lacks %s: %s", k, out)
		}
	}
	for _, secret := range []string{"SecretTitleXyz", "SecretDescriptionXyz", "SecretStreetXyz", "SecretCityXyz"} {
		if strings.Contains(out, secret) {
			t.Errorf("log contains %q: %s", secret, out)
		}
	}
}
