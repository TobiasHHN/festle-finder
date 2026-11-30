package profile

import (
	"context"
	"errors"
	"time"

	"partyfinder/backend/internal/platform/ddb"
)

// ErrNotFound is returned by Get when the user has no profile.
var ErrNotFound = errors.New("profile not found")

type service struct {
	store store
	now   func() time.Time
}

// Create stores the profile for sub if none exists. If one exists it is
// returned unchanged with created=false.
func (s service) Create(ctx context.Context, sub, first, last string) (Profile, bool, error) {
	ts := s.now().UTC().Format(time.RFC3339)
	p := Profile{ID: sub, FirstName: first, LastName: last, CreatedAt: ts, UpdatedAt: ts}
	err := s.store.PutIfAbsent(ctx, p)
	if err == nil {
		return p, true, nil
	}
	if !errors.Is(err, ddb.ErrConditionFailed) {
		return Profile{}, false, err
	}
	existing, err := s.store.Get(ctx, sub)
	if err != nil {
		return Profile{}, false, err
	}
	return existing, false, nil
}

// Get returns the profile of sub or ErrNotFound.
func (s service) Get(ctx context.Context, sub string) (Profile, error) {
	p, err := s.store.Get(ctx, sub)
	if errors.Is(err, ddb.ErrNotFound) {
		return Profile{}, ErrNotFound
	}
	return p, err
}
