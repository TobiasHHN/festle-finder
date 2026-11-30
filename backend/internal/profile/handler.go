package profile

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/ddb"
)

const maxBodyBytes = 1024

type handler struct {
	svc         service
	adminPoolID string
}

// Register mounts POST /users and GET /me/profile. Tokens issued by adminPoolID are rejected
// (empty disables the check, e.g. local dev).
func Register(mux *http.ServeMux, db ddb.Store, adminPoolID string) {
	h := handler{svc: service{store: ddbStore{db: db}, now: time.Now}, adminPoolID: adminPoolID}
	mux.HandleFunc("POST /users", h.create)
	mux.HandleFunc("GET /me/profile", h.get)
}

// caller returns the authenticated sub or writes 401/403 and returns false.
func (h handler) caller(w http.ResponseWriter, r *http.Request) (string, bool) {
	c, ok := auth.FromRequest(r)
	if !ok {
		apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
		return "", false
	}
	if h.adminPoolID != "" && c.IssuedByPool(h.adminPoolID) {
		apierr.WriteError(w, apierr.Forbidden("admin tokens cannot use this endpoint"))
		return "", false
	}
	return c.Sub, true
}

// createRequest deliberately lists only the accepted fields; anything else
// in the body (id, email, role, ...) is ignored.
type createRequest struct {
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
}

func (h handler) create(w http.ResponseWriter, r *http.Request) {
	sub, ok := h.caller(w, r)
	if !ok {
		return
	}
	var req createRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes)).Decode(&req); err != nil {
		apierr.WriteError(w, apierr.Validation("invalid JSON body"))
		return
	}
	first, err := validateName(req.FirstName)
	if err != nil {
		apierr.WriteError(w, apierr.Validation("firstName "+err.Error()))
		return
	}
	last, err := validateName(req.LastName)
	if err != nil {
		apierr.WriteError(w, apierr.Validation("lastName "+err.Error()))
		return
	}
	p, created, err := h.svc.Create(r.Context(), sub, first, last)
	if err != nil {
		apierr.WriteError(w, apierr.Internal("internal error"))
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(p)
}

// get returns the caller's own profile. The id always comes from the token;
// there is no way to name another user.
func (h handler) get(w http.ResponseWriter, r *http.Request) {
	sub, ok := h.caller(w, r)
	if !ok {
		return
	}
	p, err := h.svc.Get(r.Context(), sub)
	if errors.Is(err, ErrNotFound) {
		apierr.WriteError(w, apierr.NotFound("PROFILE_NOT_FOUND", "profile not found"))
		return
	}
	if err != nil {
		apierr.WriteError(w, apierr.Internal("internal error"))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(p)
}
