// Package event holds the event domain types and input validation (feature 004).
package event

// Event status values.
const (
	StatusPublished = "published"
	StatusDeleted   = "deleted"
)

// Event type enum values.
const (
	TypeParty      = "party"
	TypeFestival   = "festival"
	TypeConcert    = "concert"
	TypeStreetFest = "street_fest"
	TypeClub       = "club"
	TypeOther      = "other"
)

// Types lists all valid event types.
var Types = []string{TypeParty, TypeFestival, TypeConcert, TypeStreetFest, TypeClub, TypeOther}

// Address is the postal address of an event.
type Address struct {
	Street  string `json:"street" dynamodbav:"street"`
	Zip     string `json:"zip" dynamodbav:"zip"`
	City    string `json:"city" dynamodbav:"city"`
	Country string `json:"country" dynamodbav:"country"`
}

// Location is a WGS84 coordinate.
type Location struct {
	Lat float64 `json:"lat" dynamodbav:"lat"`
	Lng float64 `json:"lng" dynamodbav:"lng"`
}

// Money is an amount in minor units (cents) plus ISO currency.
type Money struct {
	Amount   int64  `json:"amount" dynamodbav:"amount"`
	Currency string `json:"currency" dynamodbav:"currency"`
}

// Price is a labelled ticket price.
type Price struct {
	Label    string `json:"label" dynamodbav:"label"`
	Amount   int64  `json:"amount" dynamodbav:"amount"`
	Currency string `json:"currency" dynamodbav:"currency"`
}

// MenuItem is a menu entry with an optional price.
type MenuItem struct {
	Name  string `json:"name" dynamodbav:"name"`
	Price *Money `json:"price,omitempty" dynamodbav:"price,omitempty"`
}

// Event is the API/response representation of an event.
type Event struct {
	ID          string     `json:"id" dynamodbav:"id"`
	OrganizerID string     `json:"organizerId" dynamodbav:"organizerId"`
	Status      string     `json:"status" dynamodbav:"status"`
	Title       string     `json:"title" dynamodbav:"title"`
	Description string     `json:"description,omitempty" dynamodbav:"description,omitempty"`
	Type        string     `json:"type" dynamodbav:"type"`
	StartsAt    string     `json:"startsAt" dynamodbav:"startsAt"`
	EndsAt      string     `json:"endsAt,omitempty" dynamodbav:"endsAt,omitempty"`
	Address     Address    `json:"address" dynamodbav:"address"`
	Location    Location   `json:"location" dynamodbav:"location"`
	Prices      []Price    `json:"prices" dynamodbav:"prices"`
	Menu        []MenuItem `json:"menu" dynamodbav:"menu"`
	ImageKeys   []string   `json:"imageKeys" dynamodbav:"imageKeys"`
	CreatedAt   string     `json:"createdAt" dynamodbav:"createdAt"`
	UpdatedAt   string     `json:"updatedAt" dynamodbav:"updatedAt"`
	DeletedAt   string     `json:"deletedAt,omitempty" dynamodbav:"deletedAt,omitempty"`
	DeletedBy   string     `json:"-" dynamodbav:"deletedBy,omitempty"`
}

// LocationInput is a client-supplied coordinate. Pointers distinguish a
// missing value from 0.
type LocationInput struct {
	Lat *float64 `json:"lat"`
	Lng *float64 `json:"lng"`
}

// MoneyInput is a client-supplied amount. Amount is *int64: a missing value is
// detectable (nil -> "is required"), and a JSON number that is not an integer
// (e.g. 10.5) makes json decoding fail, which callers must map to HTTP 400.
type MoneyInput struct {
	Amount   *int64 `json:"amount"`
	Currency string `json:"currency"`
}

// PriceInput is a client-supplied ticket price (same Amount rules as MoneyInput).
type PriceInput struct {
	Label    string `json:"label"`
	Amount   *int64 `json:"amount"`
	Currency string `json:"currency"`
}

// MenuItemInput is a client-supplied menu entry.
type MenuItemInput struct {
	Name  string      `json:"name"`
	Price *MoneyInput `json:"price,omitempty"`
}

// Input holds ONLY the client-writable fields. Decoding a request body into it
// silently drops id, organizerId, status, createdAt, updatedAt and any unknown
// field. imageKeys is accepted (used on PUT only; changed by 007): nil means
// the field was omitted or null.
type Input struct {
	Title       string          `json:"title"`
	Description string          `json:"description"`
	Type        string          `json:"type"`
	StartsAt    string          `json:"startsAt"`
	EndsAt      string          `json:"endsAt"`
	Address     Address         `json:"address"`
	Location    LocationInput   `json:"location"`
	Prices      []PriceInput    `json:"prices"`
	Menu        []MenuItemInput `json:"menu"`
	ImageKeys   *[]string       `json:"imageKeys"`
}
