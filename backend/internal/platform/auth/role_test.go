package auth

import "testing"

func TestRoleOf(t *testing.T) {
	const (
		base  = "https://cognito-idp.eu-central-1.amazonaws.com/"
		userP = "eu-central-1_USER"
		admP  = "eu-central-1_ADMIN"
	)
	tests := []struct {
		name       string
		c          Claims
		user, admn string
		want       Role
	}{
		{"admin issuer", Claims{Sub: "a", Issuer: base + admP}, userP, admP, RoleAdmin},
		{"admin token with creator group stays admin", Claims{Sub: "a", Issuer: base + admP, Groups: []string{"creator"}}, userP, admP, RoleAdmin},
		{"user creator", Claims{Sub: "u", Issuer: base + userP, Groups: []string{"creator"}}, userP, admP, RoleCreator},
		{"user creator among groups", Claims{Sub: "u", Issuer: base + userP, Groups: []string{"viewer", "creator"}}, userP, admP, RoleCreator},
		{"user no groups", Claims{Sub: "u", Issuer: base + userP}, userP, admP, RoleViewer},
		{"user other group", Claims{Sub: "u", Issuer: base + userP, Groups: []string{"viewer"}}, userP, admP, RoleViewer},
		{"unknown issuer", Claims{Sub: "x", Issuer: base + "eu-central-1_OTHER", Groups: []string{"creator"}}, userP, admP, RoleNone},
		{"empty issuer", Claims{Sub: "x", Groups: []string{"creator"}}, userP, admP, RoleNone},
		{"empty userPoolID", Claims{Sub: "u", Issuer: base + userP, Groups: []string{"creator"}}, "", admP, RoleNone},
		{"empty adminPoolID", Claims{Sub: "a", Issuer: base + admP}, userP, "", RoleNone},
		{"both empty", Claims{Sub: "u", Issuer: base + userP}, "", "", RoleNone},
		{"pool id suffix trick does not match", Claims{Sub: "u", Issuer: base + "eu-central-1_USERX", Groups: []string{"creator"}}, "USER", admP, RoleNone},
		{"partial pool id without slash boundary", Claims{Sub: "u", Issuer: base + userP}, "_USER", admP, RoleNone},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := RoleOf(tt.c, tt.user, tt.admn); got != tt.want {
				t.Fatalf("RoleOf = %q, want %q", got, tt.want)
			}
		})
	}
}
