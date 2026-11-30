package event

import (
	"context"
	"errors"
	"net/http"

	"github.com/oklog/ulid/v2"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/auth"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/logging"
)

// SoftDelete marks a published event as deleted on behalf of an admin. It is
// one conditional UpdateItem: the item stays (audit trail, images untouched),
// but loses its GSI1 keys so it drops out of the geo query. GSI2 is kept so
// the owner still sees it in GET /me/events. A missing or already deleted
// event yields ErrNotFound.
func (s *Service) SoftDelete(ctx context.Context, adminSub, id string) error {
	now := s.now().UTC().Format(TimeLayout)
	_, err := s.db.UpdateItem(ctx, eventPK(id), skMeta, ddb.UpdateInput{
		Expression: "SET #status = :deleted, deletedBy = :sub, deletedAt = :now, updatedAt = :now REMOVE GSI1PK, GSI1SK",
		Condition:  "attribute_exists(PK) AND #status = :published",
		Names:      map[string]string{"#status": "status"},
		Values: ddb.Item{
			":deleted":   str(StatusDeleted),
			":published": str(StatusPublished),
			":sub":       str(adminSub),
			":now":       str(now),
		},
	})
	if errors.Is(err, ddb.ErrConditionFailed) {
		return ErrNotFound
	}
	return err
}

// adminDelete handles DELETE /admin/events/{id} (admin pool token only).
func (h handler) adminDelete(w http.ResponseWriter, r *http.Request) {
	c, ok := auth.FromRequest(r)
	if !ok || c.Sub == "" {
		apierr.WriteError(w, apierr.Unauthorized("missing or invalid credentials"))
		return
	}
	if auth.RoleOf(c, h.userPoolID, h.adminPoolID) != auth.RoleAdmin {
		apierr.WriteError(w, apierr.Forbidden("admin role required"))
		return
	}
	id := r.PathValue("id")
	if _, err := ulid.ParseStrict(id); err != nil {
		apierr.WriteError(w, apierr.Validation("id: invalid event id"))
		return
	}
	logging.SetField(r.Context(), "eventId", id)
	if err := h.svc.SoftDelete(r.Context(), c.Sub, id); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
