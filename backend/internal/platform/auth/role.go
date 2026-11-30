package auth

// Role is the caller's role as derived from a verified JWT.
//
// Visitors (anonymous, not signed in) have no Cognito group and no token at
// all (feature 002 decision), so they never reach RoleOf; handlers treat a
// missing token as an anonymous visitor. RoleNone is for tokens that match no
// known pool.
type Role string

const (
	// RoleNone means the token matches no known pool (fail closed).
	RoleNone Role = ""
	// RoleViewer is a User Pool member without the creator group.
	RoleViewer Role = "viewer"
	// RoleCreator is a User Pool member in the creator group (approved organizer).
	RoleCreator Role = "creator"
	// RoleAdmin is any token issued by the Admin Pool.
	RoleAdmin Role = "admin"
)

// RoleOf derives the caller's role from the token issuer and groups. The admin
// issuer is checked first, so an admin token never becomes viewer or creator.
// Unknown issuers and empty pool IDs yield RoleNone.
func RoleOf(c Claims, userPoolID, adminPoolID string) Role {
	switch {
	case c.IssuedByPool(adminPoolID):
		return RoleAdmin
	case c.IssuedByPool(userPoolID) && c.HasGroup("creator"):
		return RoleCreator
	case c.IssuedByPool(userPoolID):
		return RoleViewer
	default:
		return RoleNone
	}
}
