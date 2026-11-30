package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestFromRequest(t *testing.T) {
	tests := []struct {
		name   string
		header string
		want   Claims
		ok     bool
	}{
		{"array", `{"authorizer":{"jwt":{"claims":{"sub":"u1","iss":"i","cognito:groups":["a","b"]}}}}`, Claims{"u1", "i", []string{"a", "b"}}, true},
		{"string brackets", `{"authorizer":{"jwt":{"claims":{"sub":"u1","iss":"i","cognito:groups":"[a b]"}}}}`, Claims{"u1", "i", []string{"a", "b"}}, true},
		{"string plain", `{"authorizer":{"jwt":{"claims":{"sub":"u1","cognito:groups":"a"}}}}`, Claims{"u1", "", []string{"a"}}, true},
		{"nested", `{"requestContext":{"authorizer":{"jwt":{"claims":{"sub":"u2","iss":"i"}}}}}`, Claims{"u2", "i", []string{}}, true},
		{"missing groups", `{"authorizer":{"jwt":{"claims":{"sub":"u1"}}}}`, Claims{"u1", "", []string{}}, true},
		{"invalid json", `{nope`, Claims{}, false},
		{"no sub", `{"authorizer":{"jwt":{"claims":{"iss":"i"}}}}`, Claims{}, false},
		{"no authorizer", `{}`, Claims{}, false},
		{"absent", ``, Claims{}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			if tt.header != "" {
				r.Header.Set(HeaderName, tt.header)
			}
			got, ok := FromRequest(r)
			if ok != tt.ok || !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("got %+v,%v want %+v,%v", got, ok, tt.want, tt.ok)
			}
		})
	}
}

func TestWithClaimsRoundTripAndHasGroup(t *testing.T) {
	r := WithClaims(httptest.NewRequest(http.MethodGet, "/", nil), Claims{Sub: "s", Issuer: "i", Groups: []string{"host"}})
	c, ok := FromRequest(r)
	if !ok || c.Sub != "s" || c.Issuer != "i" || !c.HasGroup("host") || c.HasGroup("admin") {
		t.Fatalf("unexpected %+v %v", c, ok)
	}
}

func TestContext(t *testing.T) {
	if _, ok := ClaimsFromContext(context.Background()); ok {
		t.Fatal("expected none")
	}
	c, ok := ClaimsFromContext(ContextWithClaims(context.Background(), Claims{Sub: "x"}))
	if !ok || c.Sub != "x" {
		t.Fatal("round trip failed")
	}
}

func TestIssuedByPool(t *testing.T) {
	const iss = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_ABC123"
	tests := []struct {
		name   string
		issuer string
		pool   string
		want   bool
	}{
		{"match", iss, "eu-central-1_ABC123", true},
		{"other pool", iss, "eu-central-1_XYZ789", false},
		{"suffix without boundary", iss, "1_ABC123", false},
		{"longer pool id", iss, "x/eu-central-1_ABC123", false},
		{"empty pool", iss, "", false},
		{"empty issuer", "", "eu-central-1_ABC123", false},
		{"both empty", "", "", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := (Claims{Issuer: tt.issuer}).IssuedByPool(tt.pool); got != tt.want {
				t.Fatalf("got %v want %v", got, tt.want)
			}
		})
	}
}
