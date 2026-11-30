// Package adminme serves the admin-only caller-identity endpoint.
package adminme

import (
	"encoding/json"
	"net/http"

	"partyfinder/backend/internal/me"
	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
)

// Register mounts GET /admin/me. Only tokens issued by the Admin Pool pass;
// an empty adminPoolID rejects everyone (fail closed).
func Register(mux *http.ServeMux, adminPoolID string) {
	mux.HandleFunc("GET /admin/me", func(w http.ResponseWriter, r *http.Request) {
		c, ok := auth.FromRequest(r)
		if !ok {
			apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
			return
		}
		if auth.RoleOf(c, "", adminPoolID) != auth.RoleAdmin {
			apierr.WriteError(w, apierr.Forbidden("admin token required"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(me.NewResponse(c))
	})
}
