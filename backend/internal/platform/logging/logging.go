// Package logging provides the structured request log and panic recovery
// middleware (spec/features/003-backend-skeleton AC-5, AC-6).
//
// Compose Request outermost and Recover inside it, around the router:
//
//	handler := logging.Request(logger)(logging.Recover()(mux))
//
// Request logs exactly one JSON line per request. A recovered panic is added
// to that same line (fields "panic" and "stack") instead of producing a second
// line, and the line carries status 500.
package logging

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"runtime/debug"
	"sync"
	"time"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
)

// NewLogger returns a JSON slog logger writing to w (stdout in main).
func NewLogger(w io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, nil))
}

type ctxKey struct{}

type loggerKey struct{}

// FromContext returns the request-scoped logger (carrying requestId) stored by
// Request, or a logger that discards everything when ctx has none.
func FromContext(ctx context.Context) *slog.Logger {
	if l, ok := ctx.Value(loggerKey{}).(*slog.Logger); ok && l != nil {
		return l
	}
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// entry collects data from inner middleware for the request log line.
type entry struct {
	panicVal any
	stack    string

	mu     sync.Mutex
	fields []field // extra attributes added via SetField, in insertion order
}

type field struct{ key, value string }

// SetField adds a key/value attribute to the single request log line of the
// request that ctx belongs to. Setting the same key twice keeps the last value.
// It is a no-op when ctx carries no request entry. Callers must not pass
// sensitive data (tokens, e-mail addresses, request bodies).
func SetField(ctx context.Context, key, value string) {
	e, ok := ctx.Value(ctxKey{}).(*entry)
	if !ok || e == nil {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	for i := range e.fields {
		if e.fields[i].key == key {
			e.fields[i].value = value
			return
		}
	}
	e.fields = append(e.fields, field{key, value})
}

type recorder struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (r *recorder) WriteHeader(code int) {
	if !r.wrote {
		r.status = code
		r.wrote = true
	}
	r.ResponseWriter.WriteHeader(code)
}

func (r *recorder) Write(b []byte) (int, error) {
	if !r.wrote {
		r.status = http.StatusOK
		r.wrote = true
	}
	return r.ResponseWriter.Write(b)
}

// Unwrap lets http.ResponseController reach the underlying writer.
func (r *recorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

// Request logs one JSON line per request with requestId, route, status,
// latencyMs and userId. It never logs headers, tokens or e-mail addresses.
// It must wrap the mux so that r.Pattern is populated after serving.
func Request(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			e := &entry{}
			reqID := requestID(r)
			ctx := contextWith(r, e)
			ctx = context.WithValue(ctx, loggerKey{}, logger.With("requestId", reqID))
			r = r.WithContext(ctx)
			rec := &recorder{ResponseWriter: w, status: http.StatusOK}
			next.ServeHTTP(rec, r) // same *Request the mux annotates with Pattern

			route := r.Pattern
			if route == "" {
				route = "unmatched"
			}
			userID := ""
			if c, ok := auth.FromRequest(r); ok {
				userID = c.Sub
			}
			attrs := []any{
				"requestId", reqID,
				"route", route,
				"status", rec.status,
				"latencyMs", time.Since(start).Milliseconds(),
				"userId", userID,
			}
			e.mu.Lock()
			for _, f := range e.fields {
				attrs = append(attrs, f.key, f.value)
			}
			e.mu.Unlock()
			level := slog.LevelInfo
			if e.panicVal != nil {
				level = slog.LevelError
				attrs = append(attrs, "panic", e.panicVal, "stack", e.stack)
			}
			logger.Log(r.Context(), level, "request", attrs...)
		})
	}
}

// Recover turns a handler panic into a 500 INTERNAL JSON response without
// leaking details. The panic is recorded on the enclosing Request log line.
func Recover() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				v := recover()
				if v == nil {
					return
				}
				if v == http.ErrAbortHandler {
					panic(v)
				}
				if e, ok := r.Context().Value(ctxKey{}).(*entry); ok {
					e.panicVal = toString(v)
					e.stack = string(debug.Stack())
				}
				apierr.WriteError(w, apierr.Internal("internal server error"))
			}()
			next.ServeHTTP(w, r)
		})
	}
}

func toString(v any) string {
	switch x := v.(type) {
	case error:
		return x.Error()
	case string:
		return x
	default:
		b, err := json.Marshal(x)
		if err != nil {
			return "panic"
		}
		return string(b)
	}
}

// requestID prefers the API Gateway / Lambda Web Adapter request id and
// falls back to a random hex id.
func requestID(r *http.Request) string {
	if id := r.Header.Get("x-amzn-requestid"); id != "" {
		return id
	}
	if raw := r.Header.Get(auth.HeaderName); raw != "" {
		var rc struct {
			RequestID      string `json:"requestId"`
			RequestContext struct {
				RequestID string `json:"requestId"`
			} `json:"requestContext"`
		}
		if json.Unmarshal([]byte(raw), &rc) == nil {
			if rc.RequestID != "" {
				return rc.RequestID
			}
			if rc.RequestContext.RequestID != "" {
				return rc.RequestContext.RequestID
			}
		}
	}
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func contextWith(r *http.Request, e *entry) context.Context {
	return context.WithValue(r.Context(), ctxKey{}, e)
}
