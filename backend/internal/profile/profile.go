// Package profile serves the user profile endpoints (feature 016).
package profile

// Profile is the first/last name record of an authenticated user. ID is the
// Cognito sub from the token.
type Profile struct {
	ID        string `json:"id"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}
