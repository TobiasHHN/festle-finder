package me

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"partyfinder/backend/internal/platform/auth"
)

const (
	userPool  = "eu-central-1_USER"
	adminPool = "eu-central-1_ADMIN"
	userIss   = "https://cognito-idp.eu-central-1.amazonaws.com/" + userPool
	adminIss  = "https://cognito-idp.eu-central-1.amazonaws.com/" + adminPool
)

func TestMe(t *testing.T) {
	tests := []struct {
		name     string
		userPool string
		claims   *auth.Claims
		status   int
		code     string
		want     string
	}{
		{"viewer", userPool, &auth.Claims{Sub: "u2", Issuer: userIss}, 200, "", `{"sub":"u2","groups":[],"issuer":"` + userIss + `"}`},
		{"empty groups slice", userPool, &auth.Claims{Sub: "u3", Issuer: userIss, Groups: []string{}}, 200, "", `{"sub":"u3","groups":[],"issuer":"` + userIss + `"}`},
		{"creator", userPool, &auth.Claims{Sub: "u1", Issuer: userIss, Groups: []string{"creator"}}, 200, "", `{"sub":"u1","groups":["creator"],"issuer":"` + userIss + `"}`},
		{"admin pool token", userPool, &auth.Claims{Sub: "a1", Issuer: adminIss}, 403, "FORBIDDEN", ""},
		{"unknown issuer", userPool, &auth.Claims{Sub: "x1", Issuer: "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_OTHER"}, 403, "FORBIDDEN", ""},
		{"empty USER_POOL_ID fails closed", "", &auth.Claims{Sub: "u1", Issuer: userIss}, 403, "FORBIDDEN", ""},
		{"no auth", userPool, nil, 401, "UNAUTHORIZED", ""},
		{"no sub", userPool, &auth.Claims{Issuer: userIss}, 401, "UNAUTHORIZED", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mux := http.NewServeMux()
			Register(mux, tc.userPool, adminPool)
			req := httptest.NewRequest(http.MethodGet, "/me", nil)
			if tc.claims != nil {
				req = auth.WithClaims(req, *tc.claims)
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != tc.status {
				t.Fatalf("status %d, want %d: %s", rec.Code, tc.status, rec.Body)
			}
			if tc.status != 200 {
				var e struct{ Error struct{ Code string } }
				_ = json.Unmarshal(rec.Body.Bytes(), &e)
				if e.Error.Code != tc.code {
					t.Fatalf("code %q, want %q", e.Error.Code, tc.code)
				}
				if tc.status == 403 && !strings.Contains(rec.Body.String(), "user pool token required") {
					t.Fatalf("message missing: %s", rec.Body)
				}
				return
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tc.want {
				t.Fatalf("body %s, want %s", got, tc.want)
			}
		})
	}
}
