package orgreq

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/cognito"
	"partyfinder/backend/internal/platform/ddb"
)

const (
	maxBodyBytes = 4 * 1024
	maxLimit     = 100
	maxUserIDLen = 128
)

type handler struct {
	svc         *Service
	userPoolID  string
	adminPoolID string
}

// Option customises Register (used by tests).
type Option func(*options)

type options struct {
	now func() time.Time
}

// WithClock injects the clock used for timestamps.
func WithClock(now func() time.Time) Option { return func(o *options) { o.now = now } }

// Register mounts the organizer-request routes (feature 008):
// POST /organizer-requests, GET /me/organizer-request (User Pool tokens) and
// GET /admin/organizer-requests, POST /admin/organizer-requests/{userId}/approve
// and .../reject (Admin Pool tokens only).
func Register(mux *http.ServeMux, store ddb.Store, groups GroupAdder, userPoolID, adminPoolID string, opts ...Option) {
	var o options
	for _, opt := range opts {
		opt(&o)
	}
	h := handler{svc: NewService(store, groups, o.now), userPoolID: userPoolID, adminPoolID: adminPoolID}
	mux.HandleFunc("POST /organizer-requests", h.create)
	mux.HandleFunc("GET /me/organizer-request", h.getMine)
	mux.HandleFunc("GET /admin/organizer-requests", h.list)
	mux.HandleFunc("POST /admin/organizer-requests/{userId}/approve", h.approve)
	mux.HandleFunc("POST /admin/organizer-requests/{userId}/reject", h.reject)
}

// caller returns the claims or writes 401 and returns false.
func (h handler) caller(w http.ResponseWriter, r *http.Request) (auth.Claims, bool) {
	c, ok := auth.FromRequest(r)
	if !ok || c.Sub == "" {
		apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
		return auth.Claims{}, false
	}
	return c, true
}

// admin returns the admin's sub or writes 401/403.
func (h handler) admin(w http.ResponseWriter, r *http.Request) (string, bool) {
	c, ok := h.caller(w, r)
	if !ok {
		return "", false
	}
	if auth.RoleOf(c, h.userPoolID, h.adminPoolID) != auth.RoleAdmin {
		apierr.WriteError(w, apierr.Forbidden("admin role required"))
		return "", false
	}
	return c.Sub, true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	var ae *apierr.Error
	switch {
	case errors.Is(err, ErrPending):
		apierr.WriteError(w, apierr.New(http.StatusConflict, "REQUEST_PENDING", "an organizer request is already pending"))
	case errors.Is(err, ErrAlreadyApproved):
		apierr.WriteError(w, apierr.New(http.StatusConflict, "ALREADY_APPROVED", "already an approved organizer"))
	case errors.Is(err, ErrNotFound):
		apierr.WriteError(w, apierr.NotFound("ORGANIZER_REQUEST_NOT_FOUND", "organizer request not found"))
	case errors.Is(err, ErrNotPending):
		apierr.WriteError(w, apierr.New(http.StatusConflict, "REQUEST_NOT_PENDING", "request is not pending"))
	case errors.Is(err, cognito.ErrUserNotFound):
		apierr.WriteError(w, apierr.NotFound("USER_NOT_FOUND", "user not found"))
	case errors.As(err, &ae):
		apierr.WriteError(w, ae)
	default:
		apierr.WriteError(w, apierr.Internal("internal error"))
	}
}

func (h handler) create(w http.ResponseWriter, r *http.Request) {
	c, ok := h.caller(w, r)
	if !ok {
		return
	}
	switch auth.RoleOf(c, h.userPoolID, h.adminPoolID) {
	case auth.RoleViewer:
	case auth.RoleCreator:
		writeErr(w, ErrAlreadyApproved)
		return
	default:
		apierr.WriteError(w, apierr.Forbidden("user role required"))
		return
	}
	var in Input
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err := dec.Decode(&in); err != nil {
		apierr.WriteError(w, apierr.Validation("invalid JSON body"))
		return
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		apierr.WriteError(w, apierr.Validation("invalid JSON body"))
		return
	}
	req, err := h.svc.Create(r.Context(), c.Sub, in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, req)
}

func (h handler) getMine(w http.ResponseWriter, r *http.Request) {
	c, ok := h.caller(w, r)
	if !ok {
		return
	}
	if role := auth.RoleOf(c, h.userPoolID, h.adminPoolID); role != auth.RoleViewer && role != auth.RoleCreator {
		apierr.WriteError(w, apierr.Forbidden("user role required"))
		return
	}
	req, err := h.svc.GetMine(r.Context(), c.Sub)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, req)
}

type listResponse struct {
	Items      []Request `json:"items"`
	NextCursor *string   `json:"nextCursor"`
}

func (h handler) list(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.admin(w, r); !ok {
		return
	}
	q := r.URL.Query()
	status := q.Get("status")
	if status == "" {
		status = StatusPending
	}
	limit := defaultLimit
	if s := q.Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > maxLimit {
			apierr.WriteError(w, apierr.Validation("limit must be an integer between 1 and 100"))
			return
		}
		limit = n
	}
	items, next, err := h.svc.List(r.Context(), status, limit, q.Get("cursor"))
	if err != nil {
		writeErr(w, err)
		return
	}
	if items == nil {
		items = []Request{}
	}
	writeJSON(w, http.StatusOK, listResponse{Items: items, NextCursor: next})
}

// validUserID reports whether id is plausible as a Cognito sub path value.
func validUserID(id string) bool {
	if id == "" || len(id) > maxUserIDLen || strings.Contains(id, "#") {
		return false
	}
	for _, r := range id {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

func (h handler) decide(w http.ResponseWriter, r *http.Request, approve bool) {
	adminSub, ok := h.admin(w, r)
	if !ok {
		return
	}
	id := r.PathValue("userId")
	if !validUserID(id) {
		writeErr(w, ErrNotFound)
		return
	}
	var (
		req Request
		err error
	)
	if approve {
		req, err = h.svc.Approve(r.Context(), adminSub, id)
	} else {
		req, err = h.svc.Reject(r.Context(), adminSub, id)
	}
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, req)
}

func (h handler) approve(w http.ResponseWriter, r *http.Request) { h.decide(w, r, true) }
func (h handler) reject(w http.ResponseWriter, r *http.Request)  { h.decide(w, r, false) }
