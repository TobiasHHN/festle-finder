package adminme

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"partyfinder/backend/internal/platform/auth"
)

const (
	adminIss = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_ADMIN"
	userIss  = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_USER"
)

func TestAdminMe(t *testing.T) {
	tests := []struct {
		name       string
		poolID     string
		claims     *auth.Claims
		wantStatus int
		wantCode   string
		wantGroups []string
	}{
		{"admin", "eu-central-1_ADMIN", &auth.Claims{Sub: "a1", Issuer: adminIss, Groups: []string{"admin"}}, 200, "", []string{"admin"}},
		{"admin nil groups", "eu-central-1_ADMIN", &auth.Claims{Sub: "a1", Issuer: adminIss}, 200, "", []string{}},
		{"user pool", "eu-central-1_ADMIN", &auth.Claims{Sub: "u1", Issuer: userIss}, 403, "FORBIDDEN", nil},
		{"user pool creator", "eu-central-1_ADMIN", &auth.Claims{Sub: "u1", Issuer: userIss, Groups: []string{"creator"}}, 403, "FORBIDDEN", nil},
		{"unknown issuer", "eu-central-1_ADMIN", &auth.Claims{Sub: "x", Issuer: "https://evil.example/eu-central-1_OTHER"}, 403, "FORBIDDEN", nil},
		{"empty admin pool config", "", &auth.Claims{Sub: "a1", Issuer: adminIss}, 403, "FORBIDDEN", nil},
		{"no claims", "eu-central-1_ADMIN", nil, 401, "UNAUTHORIZED", nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mux := http.NewServeMux()
			Register(mux, tc.poolID)
			req := httptest.NewRequest(http.MethodGet, "/admin/me", nil)
			if tc.claims != nil {
				req = auth.WithClaims(req, *tc.claims)
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (%s)", rec.Code, tc.wantStatus, rec.Body)
			}
			if tc.wantStatus == 200 {
				var got struct {
					Sub    string   `json:"sub"`
					Groups []string `json:"groups"`
					Issuer string   `json:"issuer"`
				}
				if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
					t.Fatal(err)
				}
				if got.Sub != tc.claims.Sub || got.Issuer != tc.claims.Issuer || got.Groups == nil || !reflect.DeepEqual(got.Groups, tc.wantGroups) {
					t.Fatalf("body = %s", rec.Body)
				}
				return
			}
			var body struct {
				Error struct {
					Code string `json:"code"`
				} `json:"error"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("body not JSON: %v", err)
			}
			if body.Error.Code != tc.wantCode {
				t.Fatalf("code = %q, want %q", body.Error.Code, tc.wantCode)
			}
		})
	}
}
