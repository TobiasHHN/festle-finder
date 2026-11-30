package orgreq

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"partyfinder/backend/internal/platform/apierr"
)

const (
	maxDisplayName = 100
	maxContact     = 254
	maxNote        = 500
)

func fail(field, reason string) error {
	return apierr.Validation(field + ": " + reason)
}

// text trims s and checks length (in runes) and control characters. \n is
// allowed only when allowNewline is true.
func text(field, s string, min, max int, allowNewline bool) (string, error) {
	s = strings.TrimSpace(s)
	n := utf8.RuneCountInString(s)
	if n < min {
		return "", fail(field, "is required")
	}
	if n > max {
		return "", fail(field, fmt.Sprintf("must be at most %d characters", max))
	}
	for _, r := range s {
		if r == '\n' && allowNewline {
			continue
		}
		if unicode.IsControl(r) {
			return "", fail(field, "must not contain control characters")
		}
	}
	return s, nil
}

func checkContact(s string) error {
	for _, r := range s {
		if unicode.IsSpace(r) {
			return fail("contact", "must not contain whitespace")
		}
	}
	if strings.Count(s, "@") != 1 {
		return fail("contact", "must be a valid email address")
	}
	local, domain, _ := strings.Cut(s, "@")
	if local == "" || !strings.Contains(domain, ".") {
		return fail("contact", "must be a valid email address")
	}
	for _, label := range strings.Split(domain, ".") {
		if label == "" {
			return fail("contact", "must be a valid email address")
		}
	}
	return nil
}

// Validate checks in and returns a normalized (trimmed) copy. The first
// failing rule wins and is returned as an apierr validation error.
func Validate(in Input) (Input, error) {
	var out Input
	var err error
	if out.DisplayName, err = text("displayName", in.DisplayName, 1, maxDisplayName, false); err != nil {
		return Input{}, err
	}
	if out.Contact, err = text("contact", in.Contact, 1, maxContact, false); err != nil {
		return Input{}, err
	}
	if err = checkContact(out.Contact); err != nil {
		return Input{}, err
	}
	if out.Note, err = text("note", in.Note, 0, maxNote, true); err != nil {
		return Input{}, err
	}
	return out, nil
}
