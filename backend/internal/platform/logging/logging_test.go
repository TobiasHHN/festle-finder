package logging

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const ctxHeader = `{"requestId":"req-1","authorizer":{"jwt":{"claims":{"sub":"user-42","email":"secret@example.com"}}}}`

func newHandler(buf *bytes.Buffer) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /me", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /boom", func(http.ResponseWriter, *http.Request) { panic("kaboom secret") })
	return Request(NewLogger(buf))(Recover()(mux))
}

func lines(t *testing.T, buf *bytes.Buffer) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, l := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(l), &m); err != nil {
			t.Fatalf("not JSON: %q", l)
		}
		out = append(out, m)
	}
	return out
}

func TestFromContextSharesRequestID(t *testing.T) {
	var buf bytes.Buffer
	mux := http.NewServeMux()
	mux.HandleFunc("GET /x", func(w http.ResponseWriter, r *http.Request) {
		FromContext(r.Context()).Info("handler line", "k", "v")
		w.Write([]byte("ok"))
	})
	h := Request(NewLogger(&buf))(Recover()(mux))

	for _, hdr := range []bool{true, false} { // header id and generated id
		buf.Reset()
		req := httptest.NewRequest("GET", "/x", nil)
		if hdr {
			req.Header.Set("x-amzn-request-context", ctxHeader)
		}
		h.ServeHTTP(httptest.NewRecorder(), req)
		ls := lines(t, &buf)
		if len(ls) != 2 {
			t.Fatalf("want 2 lines, got %d: %s", len(ls), buf.String())
		}
		if ls[0]["msg"] != "handler line" || ls[1]["msg"] != "request" {
			t.Fatalf("unexpected order/messages: %v", ls)
		}
		id, _ := ls[1]["requestId"].(string)
		if id == "" || ls[0]["requestId"] != id {
			t.Fatalf("requestId mismatch: %v vs %v", ls[0]["requestId"], ls[1]["requestId"])
		}
		if hdr && id != "req-1" {
			t.Fatalf("want req-1, got %q", id)
		}
	}
}

func TestFromContextWithoutRequest(t *testing.T) {
	l := FromContext(context.Background())
	if l == nil {
		t.Fatal("nil logger")
	}
	l.Info("no panic", "k", "v")
}

func TestRequestFields(t *testing.T) {
	var buf bytes.Buffer
	req := httptest.NewRequest("GET", "/me", nil)
	req.Header.Set("x-amzn-request-context", ctxHeader)
	req.Header.Set("Authorization", "Bearer tok-abc")
	newHandler(&buf).ServeHTTP(httptest.NewRecorder(), req)

	ls := lines(t, &buf)
	if len(ls) != 1 {
		t.Fatalf("want 1 line, got %d", len(ls))
	}
	m := ls[0]
	if m["requestId"] != "req-1" || m["route"] != "GET /me" || m["status"] != float64(200) || m["userId"] != "user-42" {
		t.Fatalf("bad fields: %v", m)
	}
	if _, ok := m["latencyMs"]; !ok {
		t.Fatal("latencyMs missing")
	}
	for _, bad := range []string{"tok-abc", "secret@example.com", "Bearer"} {
		if strings.Contains(buf.String(), bad) {
			t.Fatalf("log leaks %q", bad)
		}
	}
}

func TestRequestIDHeaderAndGenerated(t *testing.T) {
	var buf bytes.Buffer
	req := httptest.NewRequest("GET", "/me", nil)
	req.Header.Set("x-amzn-requestid", "hdr-9")
	newHandler(&buf).ServeHTTP(httptest.NewRecorder(), req)
	if lines(t, &buf)[0]["requestId"] != "hdr-9" {
		t.Fatal("header id not used")
	}
	buf.Reset()
	newHandler(&buf).ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/me", nil))
	m := lines(t, &buf)[0]
	if id, _ := m["requestId"].(string); len(id) != 16 {
		t.Fatalf("generated id: %v", m["requestId"])
	}
	if m["userId"] != "" {
		t.Fatalf("userId should be empty: %v", m["userId"])
	}
}

func TestUnmatched(t *testing.T) {
	var buf bytes.Buffer
	rr := httptest.NewRecorder()
	newHandler(&buf).ServeHTTP(rr, httptest.NewRequest("GET", "/nope", nil))
	m := lines(t, &buf)[0]
	if m["route"] != "unmatched" || m["status"] != float64(404) {
		t.Fatalf("got %v", m)
	}
}

func TestPanicReturns500(t *testing.T) {
	var buf bytes.Buffer
	rr := httptest.NewRecorder()
	newHandler(&buf).ServeHTTP(rr, httptest.NewRequest("GET", "/boom", nil))
	if rr.Code != 500 {
		t.Fatalf("status %d", rr.Code)
	}
	var body struct {
		Error struct{ Code, Message string }
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil || body.Error.Code != "INTERNAL" {
		t.Fatalf("body %s", rr.Body.String())
	}
	if strings.Contains(rr.Body.String(), "kaboom") {
		t.Fatal("panic detail leaked in response")
	}
	ls := lines(t, &buf)
	if len(ls) != 1 || ls[0]["status"] != float64(500) || ls[0]["route"] != "GET /boom" || ls[0]["level"] != "ERROR" {
		t.Fatalf("log: %v", ls)
	}
}

func TestSetField(t *testing.T) {
	var buf bytes.Buffer
	mux := http.NewServeMux()
	mux.HandleFunc("GET /f", func(w http.ResponseWriter, r *http.Request) {
		SetField(r.Context(), "eventId", "e-1")
		SetField(r.Context(), "dup", "first")
		SetField(r.Context(), "dup", "last")
		w.Write([]byte("ok"))
	})
	h := Request(NewLogger(&buf))(Recover()(mux))
	req := httptest.NewRequest("GET", "/f", nil)
	req.Header.Set("x-amzn-request-context", ctxHeader)
	h.ServeHTTP(httptest.NewRecorder(), req)

	ls := lines(t, &buf)
	if len(ls) != 1 {
		t.Fatalf("want 1 line, got %d: %s", len(ls), buf.String())
	}
	m := ls[0]
	if m["eventId"] != "e-1" || m["dup"] != "last" {
		t.Fatalf("fields missing/wrong: %v", m)
	}
	if m["requestId"] != "req-1" || m["route"] != "GET /f" || m["status"] != float64(200) || m["userId"] != "user-42" {
		t.Fatalf("existing fields changed: %v", m)
	}
	if _, ok := m["latencyMs"]; !ok {
		t.Fatal("latencyMs missing")
	}
}

func TestSetFieldWithoutEntry(t *testing.T) {
	SetField(context.Background(), "k", "v") // must not panic
}
