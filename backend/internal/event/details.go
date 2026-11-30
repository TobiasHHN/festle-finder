package event

import (
	"net/http"

	"github.com/oklog/ulid/v2"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/logging"
)

// get serves the public GET /events/{id}. It reads no claims: the route has no
// authorizer and the result is the same for every caller. Missing, soft-deleted
// and owner-deleted events all yield 404 EVENT_NOT_FOUND.
func (h handler) get(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, err := ulid.ParseStrict(id); err != nil {
		apierr.WriteError(w, apierr.Validation("id: invalid event id"))
		return
	}
	logging.SetField(r.Context(), "eventId", id)
	e, err := h.svc.GetPublic(r.Context(), id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, toPublicDetails(e))
}
