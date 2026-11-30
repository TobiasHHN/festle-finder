package event

import (
	"context"
	"strings"

	"partyfinder/backend/internal/platform/logging"
)

// ImageDeleter removes one image object by its S3 key. Implementations must
// treat a missing object as success.
type ImageDeleter interface {
	Delete(ctx context.Context, key string) error
}

// removedKeys returns the keys in old that are not in cur, in old's order.
func removedKeys(old, cur []string) []string {
	keep := make(map[string]struct{}, len(cur))
	for _, k := range cur {
		keep[k] = struct{}{}
	}
	var out []string
	for _, k := range old {
		if _, ok := keep[k]; !ok {
			out = append(out, k)
		}
	}
	return out
}

// deleteImages removes the image objects of an event, best effort: keys that
// are not under images/<organizerID>/ are skipped, failures are logged and
// never returned.
func (s *Service) deleteImages(ctx context.Context, organizerID, eventID string, keys []string) {
	if s.deleter == nil || len(keys) == 0 {
		return
	}
	log := logging.FromContext(ctx)
	prefix := "images/" + organizerID + "/"
	for _, key := range keys {
		if !strings.HasPrefix(key, prefix) {
			log.Warn("image cleanup skipped", "eventId", eventID, "key", key, "reason", "key outside organizer prefix")
			continue
		}
		if err := s.deleter.Delete(ctx, key); err != nil {
			log.Warn("image cleanup failed", "eventId", eventID, "key", key, "error", err.Error())
		}
	}
}
