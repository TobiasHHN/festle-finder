package upload

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"

	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/logging"
	"partyfinder/backend/internal/platform/s3post"
)

const (
	userPool  = "eu-central-1_USER"
	adminPool = "eu-central-1_ADMIN"
	sub       = "11111111-2222-3333-4444-555555555555"
	issBase   = "https://cognito-idp.eu-central-1.amazonaws.com/"
)

var fixedExpiry = time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)

type call struct {
	key, ct string
	size    int64
}

type fakePresigner struct {
	calls []call
	err   error
}

func (f *fakePresigner) Presign(_ context.Context, key, ct string, size int64) (s3post.Form, error) {
	f.calls = append(f.calls, call{key, ct, size})
	if f.err != nil {
		return s3post.Form{}, f.err
	}
	return s3post.Form{URL: "https://bucket.example/", Fields: map[string]string{"k": "v"}, ExpiresAt: fixedExpiry}, nil
}

func creator() *auth.Claims {
	return &auth.Claims{Sub: sub, Issuer: issBase + userPool, Groups: []string{"creator"}}
}

func do(h http.Handler, c *auth.Claims, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, "/uploads", strings.NewReader(body))
	if c != nil {
		r = auth.WithClaims(r, *c)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func setup(p Presigner) http.Handler {
	mux := http.NewServeMux()
	Register(mux, p, userPool, adminPool)
	return mux
}

func body(ct string, size any) string {
	b, _ := json.Marshal(map[string]any{"contentType": ct, "size": size})
	return string(b)
}

func errCode(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	var e struct{ Error struct{ Code string } }
	if err := json.Unmarshal(w.Body.Bytes(), &e); err != nil {
		t.Fatalf("bad error body %q", w.Body.String())
	}
	return e.Error.Code
}

func TestAC1_CreatorGetsForm(t *testing.T) {
	f := &fakePresigner{}
	w := do(setup(f), creator(), body("image/jpeg", 1000))
	if w.Code != 200 {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var got response
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	re := regexp.MustCompile("^images/" + sub + `/[0-9A-HJKMNP-TV-Z]{26}\.jpg$`)
	if !re.MatchString(got.Key) {
		t.Errorf("key %q", got.Key)
	}
	if got.URL != "https://bucket.example/" || got.Fields["k"] != "v" || got.ExpiresAt != "2030-01-02T03:04:05Z" {
		t.Errorf("response %+v", got)
	}
	if len(f.calls) != 1 || f.calls[0] != (call{got.Key, "image/jpeg", 1000}) {
		t.Errorf("calls %+v", f.calls)
	}
}

func TestAC1_RealPresignerNoNetwork(t *testing.T) {
	clock := time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC)
	creds := aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) {
		return aws.Credentials{AccessKeyID: "AKIATEST", SecretAccessKey: "secret", SessionToken: "tok"}, nil
	})
	p := s3post.NewPresigner("bucket", "eu-central-1", creds, func() time.Time { return clock }, 5*time.Minute)
	w := do(setup(p), creator(), body("image/png", 2048))
	if w.Code != 200 {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var got response
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	if got.ExpiresAt != "2030-01-01T12:05:00Z" {
		t.Errorf("expiresAt %q", got.ExpiresAt)
	}
	if got.Fields["Policy"] == "" || got.Fields["key"] != got.Key || got.URL == "" {
		t.Errorf("response %+v", got)
	}
}

func TestAC2_Extensions(t *testing.T) {
	for ct, ext := range map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"} {
		f := &fakePresigner{}
		w := do(setup(f), creator(), body(ct, 10))
		if w.Code != 200 || !strings.HasSuffix(f.calls[0].key, ext) {
			t.Errorf("%s: status %d calls %+v", ct, w.Code, f.calls)
		}
	}
}

func TestAC2_CustomIDGenerator(t *testing.T) {
	f := &fakePresigner{}
	mux := http.NewServeMux()
	Register(mux, f, userPool, adminPool, WithIDGenerator(func() string { return "FIXED" }))
	do(mux, creator(), body("image/webp", 10))
	if f.calls[0].key != "images/"+sub+"/FIXED.webp" {
		t.Errorf("key %q", f.calls[0].key)
	}
}

func TestAC4_ContentType(t *testing.T) {
	bodies := []string{
		body("image/gif", 10), body("application/pdf", 10), body("", 10),
		`{"size":10}`, body("IMAGE/JPEG", 10), body("image/jpeg ", 10),
	}
	for _, b := range bodies {
		f := &fakePresigner{}
		w := do(setup(f), creator(), b)
		if w.Code != 400 || errCode(t, w) != "VALIDATION_ERROR" || len(f.calls) != 0 {
			t.Errorf("%s: status %d calls %d", b, w.Code, len(f.calls))
		}
	}
}

func TestAC5_Size(t *testing.T) {
	bad := []string{
		`{"contentType":"image/jpeg"}`,
		`{"contentType":"image/jpeg","size":0}`,
		`{"contentType":"image/jpeg","size":-1}`,
		`{"contentType":"image/jpeg","size":1.5}`,
		`{"contentType":"image/jpeg","size":"1"}`,
		`{"contentType":"image/jpeg","size":null}`,
		`{"contentType":"image/jpeg","size":5242881}`,
	}
	for _, b := range bad {
		f := &fakePresigner{}
		w := do(setup(f), creator(), b)
		if w.Code != 400 || errCode(t, w) != "VALIDATION_ERROR" || len(f.calls) != 0 {
			t.Errorf("%s: status %d calls %d", b, w.Code, len(f.calls))
		}
	}
	for _, s := range []int64{1, 5242880} {
		f := &fakePresigner{}
		w := do(setup(f), creator(), body("image/jpeg", s))
		if w.Code != 200 || f.calls[0].size != s {
			t.Errorf("size %d: status %d", s, w.Code)
		}
	}
}

func TestAC6_Body(t *testing.T) {
	big := fmt.Sprintf(`{"contentType":"image/jpeg","size":10,"pad":"%s"}`, strings.Repeat("a", 2000))
	bad := []string{
		`{not json`, ``,
		body("image/jpeg", 10) + body("image/jpeg", 10),
		body("image/jpeg", 10) + ` x`,
		`{"contentType":"image/jpeg","size":10,"filename":"a.jpg"}`,
		big,
		`{"contentType":"image/jpeg","size":10}` + strings.Repeat(" ", 2000),
	}
	for _, b := range bad {
		f := &fakePresigner{}
		w := do(setup(f), creator(), b)
		if w.Code != 400 || errCode(t, w) != "VALIDATION_ERROR" || len(f.calls) != 0 {
			t.Errorf("%.40q: status %d calls %d", b, w.Code, len(f.calls))
		}
	}
}

func TestAC7_Auth(t *testing.T) {
	cases := []struct {
		name string
		c    *auth.Claims
		want int
	}{
		{"no claims", nil, 401},
		{"empty sub", &auth.Claims{Issuer: issBase + userPool, Groups: []string{"creator"}}, 401},
		{"viewer", &auth.Claims{Sub: sub, Issuer: issBase + userPool}, 403},
		{"admin", &auth.Claims{Sub: sub, Issuer: issBase + adminPool, Groups: []string{"creator"}}, 403},
		{"unknown issuer", &auth.Claims{Sub: sub, Issuer: issBase + "other", Groups: []string{"creator"}}, 403},
	}
	for _, tc := range cases {
		f := &fakePresigner{}
		w := do(setup(f), tc.c, body("image/jpeg", 10))
		want := map[int]string{401: "UNAUTHORIZED", 403: "FORBIDDEN"}[tc.want]
		if w.Code != tc.want || errCode(t, w) != want || len(f.calls) != 0 {
			t.Errorf("%s: status %d calls %d", tc.name, w.Code, len(f.calls))
		}
	}
}

func TestAC24_BucketNotConfigured(t *testing.T) {
	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, nil))
	f := &fakePresigner{err: s3post.ErrBucketNotConfigured}
	h := logging.Request(logger)(setup(f))
	r := httptest.NewRequest(http.MethodPost, "/uploads", strings.NewReader(body("image/jpeg", 10)))
	r = auth.WithClaims(r, *creator())
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 500 || errCode(t, w) != "INTERNAL" {
		t.Fatalf("status %d body %s", w.Code, w.Body)
	}
	var errLines int
	for _, l := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(l), &m); err != nil {
			t.Fatalf("bad log line %q", l)
		}
		if m["level"] == "ERROR" && m["msg"] != "request" {
			errLines++
			if m["requestId"] == nil || m["requestId"] == "" {
				t.Errorf("no requestId: %s", l)
			}
		}
	}
	if errLines != 1 {
		t.Errorf("error lines = %d\n%s", errLines, buf.String())
	}
}

func TestPresignOtherErrorIs500(t *testing.T) {
	w := do(setup(&fakePresigner{err: errors.New("boom")}), creator(), body("image/jpeg", 10))
	if w.Code != 500 || errCode(t, w) != "INTERNAL" {
		t.Errorf("status %d", w.Code)
	}
}
