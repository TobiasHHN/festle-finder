package event

import "math"

// PublicEventDetails is the public (unauthenticated) representation of an
// event. It deliberately has no organizerId, status or deletedAt.
type PublicEventDetails struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Description string     `json:"description,omitempty"`
	Type        string     `json:"type"`
	StartsAt    string     `json:"startsAt"`
	EndsAt      string     `json:"endsAt,omitempty"`
	Address     Address    `json:"address"`
	Location    Location   `json:"location"`
	Prices      []Price    `json:"prices"`
	Menu        []MenuItem `json:"menu"`
	ImageKeys   []string   `json:"imageKeys"`
	CreatedAt   string     `json:"createdAt"`
	UpdatedAt   string     `json:"updatedAt"`
}

// PublicEvent is the public representation of an event in search results:
// the details plus the distance to the search origin (flattened in JSON).
type PublicEvent struct {
	PublicEventDetails
	DistanceKm float64 `json:"distanceKm"`
}

// toPublicDetails copies the public fields of e explicitly (no embedding of
// Event) and turns nil lists into empty slices.
func toPublicDetails(e Event) PublicEventDetails {
	d := PublicEventDetails{
		ID:          e.ID,
		Title:       e.Title,
		Description: e.Description,
		Type:        e.Type,
		StartsAt:    e.StartsAt,
		EndsAt:      e.EndsAt,
		Address:     e.Address,
		Location:    e.Location,
		Prices:      e.Prices,
		Menu:        e.Menu,
		ImageKeys:   e.ImageKeys,
		CreatedAt:   e.CreatedAt,
		UpdatedAt:   e.UpdatedAt,
	}
	if d.Prices == nil {
		d.Prices = []Price{}
	}
	if d.Menu == nil {
		d.Menu = []MenuItem{}
	}
	if d.ImageKeys == nil {
		d.ImageKeys = []string{}
	}
	return d
}

// toPublic builds the search result item and rounds the distance to one decimal.
func toPublic(e Event, distKm float64) PublicEvent {
	return PublicEvent{
		PublicEventDetails: toPublicDetails(e),
		DistanceKm:         math.Round(distKm*10) / 10,
	}
}
