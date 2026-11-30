// Package health serves the unauthenticated liveness endpoint.
package health

import (
	"encoding/json"
	"net/http"
)

// Register mounts GET /health. It has no dependencies and never touches DynamoDB.
func Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /health", handle)
}

func handle(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}
