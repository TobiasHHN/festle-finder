package profile

import (
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxNameRunes = 50

// validateName trims s and checks it is non-empty, at most maxNameRunes runes
// and free of control characters.
func validateName(s string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", errors.New("must not be empty")
	}
	if utf8.RuneCountInString(s) > maxNameRunes {
		return "", errors.New("must be at most 50 characters")
	}
	for _, r := range s {
		if unicode.IsControl(r) {
			return "", errors.New("must not contain control characters")
		}
	}
	return s, nil
}
