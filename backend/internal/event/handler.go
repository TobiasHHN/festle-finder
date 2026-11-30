package event

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/logging"
)

const (
	maxBodyBytes = 32 * 1024
	maxLimit     = 100
)

type handler struct {
	svc         *Service
	userPoolID  string
	adminPoolID string
}

// Option customises Register (used by tests).
type Option func(*options)

type options struct {
	now   func() time.Time
	newID func() string
	del   ImageDeleter
}

// WithImageDeleter sets the deleter used to remove orphaned image objects
// after an event update or delete. A nil deleter disables cleanup.
func WithImageDeleter(d ImageDeleter) Option { return func(o *options) { o.del = d } }

// WithClock injects the clock used for validation and timestamps.
func WithClock(now func() time.Time) Option { return func(o *options) { o.now = now } }

// WithIDGenerator injects the event ID generator.
func WithIDGenerator(newID func() string) Option { return func(o *options) { o.newID = newID } }

// Register mounts the public routes GET /events (search) and GET /events/{id}
// (details), which read no claims, and the organizer routes POST /events,
// PUT /events/{id}, DELETE /events/{id} and GET /me/events. Only creators (User
// Pool token with the creator group) may use the organizer routes.
func Register(mux *http.ServeMux, store ddb.Store, userPoolID, adminPoolID string, opts ...Option) {
	var o options
	for _, opt := range opts {
		opt(&o)
	}
	svc := NewService(store, o.now, o.newID)
	svc.deleter = o.del
	h := handler{svc: svc, userPoolID: userPoolID, adminPoolID: adminPoolID}
	mux.HandleFunc("GET /events", h.search)
	mux.HandleFunc("GET /events/{id}", h.get)
	mux.HandleFunc("POST /events", h.create)
	mux.HandleFunc("PUT /events/{id}", h.replace)
	mux.HandleFunc("DELETE /events/{id}", h.delete)
	mux.HandleFunc("GET /me/events", h.listMine)
	mux.HandleFunc("DELETE /admin/events/{id}", h.adminDelete)
}

// creator returns the caller's sub or writes 401/403 and returns false.
func (h handler) creator(w http.ResponseWriter, r *http.Request) (string, bool) {
	c, ok := auth.FromRequest(r)
	if !ok || c.Sub == "" {
		apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
		return "", false
	}
	if auth.RoleOf(c, h.userPoolID, h.adminPoolID) != auth.RoleCreator {
		apierr.WriteError(w, apierr.Forbidden("creator role required"))
		return "", false
	}
	return c.Sub, true
}

func decodeInput(w http.ResponseWriter, r *http.Request) (Input, bool) {
	var in Input
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err := dec.Decode(&in); err != nil {
		apierr.WriteError(w, apierr.Validation("invalid JSON body"))
		return Input{}, false
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		apierr.WriteError(w, apierr.Validation("invalid JSON body"))
		return Input{}, false
	}
	return in, true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	var ae *apierr.Error
	switch {
	case errors.Is(err, ErrNotFound):
		apierr.WriteError(w, apierr.NotFound("EVENT_NOT_FOUND", "event not found"))
	case errors.Is(err, ErrForbidden):
		apierr.WriteError(w, apierr.Forbidden("not your event"))
	case errors.As(err, &ae):
		apierr.WriteError(w, ae)
	default:
		apierr.WriteError(w, apierr.Internal("internal error"))
	}
}

func (h handler) create(w http.ResponseWriter, r *http.Request) {
	sub, ok := h.creator(w, r)
	if !ok {
		return
	}
	in, ok := decodeInput(w, r)
	if !ok {
		return
	}
	e, err := h.svc.Create(r.Context(), sub, in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, e)
}

func (h handler) replace(w http.ResponseWriter, r *http.Request) {
	sub, ok := h.creator(w, r)
	if !ok {
		return
	}
	in, ok := decodeInput(w, r)
	if !ok {
		return
	}
	e, err := h.svc.Replace(r.Context(), sub, r.PathValue("id"), in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (h handler) delete(w http.ResponseWriter, r *http.Request) {
	sub, ok := h.creator(w, r)
	if !ok {
		return
	}
	if err := h.svc.Delete(r.Context(), sub, r.PathValue("id")); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type listResponse struct {
	Items      []Event `json:"items"`
	NextCursor *string `json:"nextCursor"`
}

func (h handler) listMine(w http.ResponseWriter, r *http.Request) {
	sub, ok := h.creator(w, r)
	if !ok {
		return
	}
	limit := defaultLimit
	if s := r.URL.Query().Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > maxLimit {
			apierr.WriteError(w, apierr.Validation("limit must be an integer between 1 and 100"))
			return
		}
		limit = n
	}
	items, next, err := h.svc.ListMine(r.Context(), sub, limit, r.URL.Query().Get("cursor"))
	if err != nil {
		writeErr(w, err)
		return
	}
	if items == nil {
		items = []Event{}
	}
	writeJSON(w, http.StatusOK, listResponse{Items: items, NextCursor: next})
}

type searchResponse struct {
	Items      []PublicEvent `json:"items"`
	NextCursor *string       `json:"nextCursor"`
}

// search serves the public GET /events. It reads no claims: the route has no
// authorizer and the result is the same for every caller.
func (h handler) search(w http.ResponseWriter, r *http.Request) {
	p, perr := parseSearchParams(r.URL.Query(), h.svc.now())
	if perr != nil {
		apierr.WriteError(w, perr)
		return
	}
	lastSK := ""
	if p.cursor != "" {
		var cerr *apierr.Error
		lastSK, cerr = decodeSearchCursor(p.cursor, searchHash(p))
		if cerr != nil {
			apierr.WriteError(w, cerr)
			return
		}
	}
	items, next, err := h.svc.Search(r.Context(), p, lastSK)
	if err != nil {
		writeErr(w, err)
		return
	}
	if items == nil {
		items = []PublicEvent{}
	}
	logging.SetField(r.Context(), "resultCount", strconv.Itoa(len(items)))
	writeJSON(w, http.StatusOK, searchResponse{Items: items, NextCursor: next})
}
