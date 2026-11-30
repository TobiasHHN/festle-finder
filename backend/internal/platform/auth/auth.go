// Package auth extracts verified JWT claims from the API Gateway HTTP API
// request context. API Gateway validates the JWT; this package only reads it.
package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
)

// HeaderName carries the API Gateway request context as JSON.
const HeaderName = "x-amzn-request-context"

// Claims are the JWT claims the backend cares about.
type Claims struct {
	Sub    string
	Issuer string
	Groups []string
}

// HasGroup reports whether the caller is a member of group g.
func (c Claims) HasGroup(g string) bool {
	for _, x := range c.Groups {
		if x == g {
			return true
		}
	}
	return false
}

// IssuedByPool reports whether the token was issued by the Cognito user pool
// poolID. The issuer is https://cognito-idp.<region>.amazonaws.com/<poolId>,
// so the pool ID must follow a "/" boundary.
func (c Claims) IssuedByPool(poolID string) bool {
	if poolID == "" || c.Issuer == "" {
		return false
	}
	return strings.HasSuffix(c.Issuer, "/"+poolID)
}

type authorizer struct {
	JWT struct {
		Claims map[string]any `json:"claims"`
	} `json:"jwt"`
}

type reqCtx struct {
	Authorizer     *authorizer `json:"authorizer"`
	RequestContext *struct {
		Authorizer *authorizer `json:"authorizer"`
	} `json:"requestContext"`
}

// FromRequest parses claims from the request context header. ok is false if
// the header is absent or invalid, or if sub is empty.
func FromRequest(r *http.Request) (Claims, bool) {
	raw := r.Header.Get(HeaderName)
	if raw == "" {
		return Claims{}, false
	}
	var rc reqCtx
	if err := json.Unmarshal([]byte(raw), &rc); err != nil {
		return Claims{}, false
	}
	a := rc.Authorizer
	if a == nil && rc.RequestContext != nil {
		a = rc.RequestContext.Authorizer
	}
	if a == nil {
		return Claims{}, false
	}
	m := a.JWT.Claims
	sub, _ := m["sub"].(string)
	if sub == "" {
		return Claims{}, false
	}
	iss, _ := m["iss"].(string)
	return Claims{Sub: sub, Issuer: iss, Groups: parseGroups(m["cognito:groups"])}, true
}

func parseGroups(v any) []string {
	out := []string{}
	switch g := v.(type) {
	case []any:
		for _, e := range g {
			if s, ok := e.(string); ok && s != "" {
				out = append(out, s)
			}
		}
	case string:
		s := strings.TrimSpace(g)
		s = strings.TrimPrefix(s, "[")
		s = strings.TrimSuffix(s, "]")
		out = append(out, strings.Fields(s)...)
	}
	return out
}

// WithClaims returns a copy of r carrying c in the request context header
// (top-level authorizer form). Intended for tests in other packages.
func WithClaims(r *http.Request, c Claims) *http.Request {
	groups := c.Groups
	if groups == nil {
		groups = []string{}
	}
	b, _ := json.Marshal(map[string]any{
		"authorizer": map[string]any{"jwt": map[string]any{"claims": map[string]any{
			"sub": c.Sub, "iss": c.Issuer, "cognito:groups": groups,
		}}},
	})
	r2 := r.Clone(r.Context())
	r2.Header.Set(HeaderName, string(b))
	return r2
}

type ctxKey struct{}

// ContextWithClaims stores c in ctx.
func ContextWithClaims(ctx context.Context, c Claims) context.Context {
	return context.WithValue(ctx, ctxKey{}, c)
}

// ClaimsFromContext retrieves claims stored by ContextWithClaims.
func ClaimsFromContext(ctx context.Context) (Claims, bool) {
	c, ok := ctx.Value(ctxKey{}).(Claims)
	return c, ok
}
