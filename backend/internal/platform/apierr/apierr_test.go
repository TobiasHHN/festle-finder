package apierr

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func decode(t *testing.T, rec *httptest.ResponseRecorder) map[string]map[string]string {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("Content-Type = %q", ct)
	}
	var got map[string]map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
	return got
}

func TestConstructorsAndWriteError(t *testing.T) {
	tests := []struct {
		name   string
		err    *Error
		status int
		code   string
	}{
		{"unauthorized", Unauthorized("m"), 401, "UNAUTHORIZED"},
		{"forbidden", Forbidden("m"), 403, "FORBIDDEN"},
		{"not found", NotFound("EVENT_NOT_FOUND", "m"), 404, "EVENT_NOT_FOUND"},
		{"validation", Validation("m"), 400, "VALIDATION_ERROR"},
		{"internal", Internal("m"), 500, "INTERNAL"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			WriteError(rec, tt.err)
			if rec.Code != tt.status {
				t.Errorf("status = %d, want %d", rec.Code, tt.status)
			}
			got := decode(t, rec)["error"]
			if got["code"] != tt.code || got["message"] != "m" {
				t.Errorf("body = %v", got)
			}
			if tt.err.Error() == "" {
				t.Error("empty Error()")
			}
		})
	}
}

func TestHandlers(t *testing.T) {
	tests := []struct {
		name   string
		h      http.Handler
		status int
		code   string
	}{
		{"not found", NotFoundHandler(), 404, "NOT_FOUND"},
		{"method not allowed", MethodNotAllowedHandler(), 405, "METHOD_NOT_ALLOWED"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			tt.h.ServeHTTP(rec, httptest.NewRequest("GET", "/x", nil))
			if rec.Code != tt.status {
				t.Errorf("status = %d, want %d", rec.Code, tt.status)
			}
			if got := decode(t, rec)["error"]; got["code"] != tt.code || got["message"] == "" {
				t.Errorf("body = %v", got)
			}
		})
	}
}
