// Package apierr defines the API error type and JSON error responses
// (spec/CONVENTIONS.md §2): {"error":{"code":"...","message":"..."}}.
package apierr

import (
	"encoding/json"
	"net/http"
)

// Error is an API error carrying its HTTP status.
type Error struct {
	Status  int
	Code    string
	Message string
}

// Error implements the error interface.
func (e *Error) Error() string { return e.Code + ": " + e.Message }

type body struct {
	Error detail `json:"error"`
}

type detail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// Write emits the standard JSON error envelope with the given status.
func Write(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body{Error: detail{Code: code, Message: message}})
}

// WriteError writes e as a JSON error response.
func WriteError(w http.ResponseWriter, e *Error) {
	Write(w, e.Status, e.Code, e.Message)
}

// New builds an Error.
func New(status int, code, message string) *Error {
	return &Error{Status: status, Code: code, Message: message}
}

// Unauthorized returns a 401 error with code UNAUTHORIZED.
func Unauthorized(message string) *Error {
	return New(http.StatusUnauthorized, "UNAUTHORIZED", message)
}

// Forbidden returns a 403 error with code FORBIDDEN.
func Forbidden(message string) *Error {
	return New(http.StatusForbidden, "FORBIDDEN", message)
}

// NotFound returns a 404 error with the given code (e.g. EVENT_NOT_FOUND).
func NotFound(code, message string) *Error {
	return New(http.StatusNotFound, code, message)
}

// Validation returns a 400 error with code VALIDATION_ERROR.
func Validation(message string) *Error {
	return New(http.StatusBadRequest, "VALIDATION_ERROR", message)
}

// Internal returns a 500 error with code INTERNAL.
func Internal(message string) *Error {
	return New(http.StatusInternalServerError, "INTERNAL", message)
}

// NotFoundHandler answers unknown routes with 404 NOT_FOUND.
func NotFoundHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		Write(w, http.StatusNotFound, "NOT_FOUND", "route not found")
	})
}

// MethodNotAllowedHandler answers wrong methods with 405 METHOD_NOT_ALLOWED.
func MethodNotAllowedHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		Write(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
	})
}
