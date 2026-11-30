// Package upload implements POST /uploads: presigned S3 POST forms for event
// images (spec/features/007-image-upload).
package upload

import (
	"context"
	crand "crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/oklog/ulid/v2"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/logging"
	"partyfinder/backend/internal/platform/s3post"
)

// Presigner issues presigned POST forms.
type Presigner interface {
	Presign(ctx context.Context, key, contentType string, size int64) (s3post.Form, error)
}

// Option customises Register (used by tests).
type Option func(*options)

type options struct{ newID func() string }

// WithIDGenerator injects the object ID generator.
func WithIDGenerator(newID func() string) Option { return func(o *options) { o.newID = newID } }

type handler struct {
	p           Presigner
	userPoolID  string
	adminPoolID string
	newID       func() string
}

// Register mounts POST /uploads (creators only).
func Register(mux *http.ServeMux, p Presigner, userPoolID, adminPoolID string, opts ...Option) {
	var o options
	for _, opt := range opts {
		opt(&o)
	}
	if o.newID == nil {
		o.newID = defaultIDGen()
	}
	h := handler{p: p, userPoolID: userPoolID, adminPoolID: adminPoolID, newID: o.newID}
	mux.HandleFunc("POST /uploads", h.create)
}

func defaultIDGen() func() string {
	var mu sync.Mutex
	entropy := ulid.Monotonic(crand.Reader, 0)
	return func() string {
		mu.Lock()
		defer mu.Unlock()
		return ulid.MustNew(ulid.Timestamp(time.Now()), entropy).String()
	}
}

type response struct {
	Key       string            `json:"key"`
	URL       string            `json:"url"`
	Fields    map[string]string `json:"fields"`
	ExpiresAt string            `json:"expiresAt"`
}

func (h handler) create(w http.ResponseWriter, r *http.Request) {
	c, ok := auth.FromRequest(r)
	if !ok || c.Sub == "" {
		apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
		return
	}
	if auth.RoleOf(c, h.userPoolID, h.adminPoolID) != auth.RoleCreator {
		apierr.WriteError(w, apierr.Forbidden("creator role required"))
		return
	}
	in, aerr := decode(w, r)
	if aerr != nil {
		apierr.WriteError(w, aerr)
		return
	}
	ext, size, aerr := validate(in)
	if aerr != nil {
		apierr.WriteError(w, aerr)
		return
	}
	key := "images/" + c.Sub + "/" + h.newID() + "." + ext
	form, err := h.p.Presign(r.Context(), key, in.ContentType, size)
	if err != nil {
		msg := "presign failed"
		if errors.Is(err, s3post.ErrBucketNotConfigured) {
			msg = "image bucket not configured"
		}
		logging.FromContext(r.Context()).Error(msg, "error", err.Error())
		apierr.WriteError(w, apierr.Internal("internal error"))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(response{
		Key: key, URL: form.URL, Fields: form.Fields,
		ExpiresAt: form.ExpiresAt.UTC().Format("2006-01-02T15:04:05Z"),
	})
}
