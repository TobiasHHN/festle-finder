// Package me serves the authenticated caller-identity endpoint.
package me

import (
	"encoding/json"
	"net/http"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
)

// Response is the body of GET /me.
type Response struct {
	Sub    string   `json:"sub"`
	Groups []string `json:"groups"`
	Issuer string   `json:"issuer"`
}

// NewResponse builds the identity body for verified claims (groups never null).
func NewResponse(c auth.Claims) Response {
	groups := c.Groups
	if groups == nil {
		groups = []string{}
	}
	return Response{Sub: c.Sub, Groups: groups, Issuer: c.Issuer}
}

// Register mounts GET /me. Only User Pool tokens (viewer or creator) pass;
// admin tokens, unknown issuers and an empty userPoolID are rejected (fail
// closed). Admins use /admin/me.
func Register(mux *http.ServeMux, userPoolID, adminPoolID string) {
	mux.HandleFunc("GET /me", func(w http.ResponseWriter, r *http.Request) {
		c, ok := auth.FromRequest(r)
		if !ok {
			apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
			return
		}
		if role := auth.RoleOf(c, userPoolID, adminPoolID); role != auth.RoleViewer && role != auth.RoleCreator {
			apierr.WriteError(w, apierr.Forbidden("user pool token required"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(NewResponse(c))
	})
}
