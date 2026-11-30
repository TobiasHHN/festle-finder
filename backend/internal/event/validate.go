package event

import (
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"partyfinder/backend/internal/platform/apierr"
)

// TimeLayout is the normalized UTC timestamp format.
const TimeLayout = "2006-01-02T15:04:05Z"

const (
	maxTitle       = 100
	maxDescription = 2000
	maxAddrField   = 100
	maxPrices      = 20
	maxPriceLabel  = 50
	maxMenu        = 100
	maxMenuName    = 100
	maxAmount      = 10_000_000
	currencyEUR    = "EUR"
)

func fail(field, reason string) error {
	return apierr.Validation(field + ": " + reason)
}

// text trims s and checks length (in runes) and control characters. All control
// characters (including \r and \t) are rejected; \n is allowed only when
// allowNewline is true (description).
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

func parseTime(field, s string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}, fail(field, "must be RFC 3339 with timezone, e.g. 2026-07-18T18:00:00Z")
	}
	return t.UTC(), nil
}

func checkMoney(field string, amount *int64, currency string) (string, error) {
	if amount == nil {
		return "", fail(field+".amount", "is required")
	}
	if *amount < 0 || *amount > maxAmount {
		return "", fail(field+".amount", fmt.Sprintf("must be an integer between 0 and %d", maxAmount))
	}
	if currency != currencyEUR {
		return "", fail(field+".currency", "must be EUR")
	}
	return currency, nil
}

const maxImageKeys = 5

// ValidateImageKeys checks that keys is a valid imageKeys list for the
// organizer sub: at most 5, no empty strings, all distinct, and each of the
// form images/<sub>/<ULID>.(jpg|png|webp). An empty list is valid.
func ValidateImageKeys(keys []string, sub string) error {
	if len(keys) > maxImageKeys {
		return fail("imageKeys", fmt.Sprintf("must have at most %d entries", maxImageKeys))
	}
	re, err := regexp.Compile(`^images/` + regexp.QuoteMeta(sub) + `/[0-9A-HJKMNP-TV-Z]{26}\.(jpg|png|webp)$`)
	if err != nil {
		return fail("imageKeys", "invalid owner")
	}
	seen := make(map[string]struct{}, len(keys))
	for _, k := range keys {
		if k == "" {
			return fail("imageKeys", "must not contain empty entries")
		}
		if _, dup := seen[k]; dup {
			return fail("imageKeys", "must not contain duplicates")
		}
		seen[k] = struct{}{}
		if !re.MatchString(k) {
			return fail("imageKeys", "contains an invalid image key")
		}
	}
	return nil
}

// Validate checks in and returns a normalized copy (trimmed strings, UTC times
// formatted as TimeLayout). The first failing rule wins and is returned as an
// apierr validation error. If isCreate, startsAt must not be before now.
func Validate(in Input, now time.Time, isCreate bool) (Input, error) {
	var out Input
	var err error

	if out.Title, err = text("title", in.Title, 1, maxTitle, false); err != nil {
		return Input{}, err
	}
	if strings.TrimSpace(in.Description) != "" {
		if out.Description, err = text("description", in.Description, 0, maxDescription, true); err != nil {
			return Input{}, err
		}
	}
	valid := false
	for _, t := range Types {
		if in.Type == t {
			valid = true
		}
	}
	if !valid {
		return Input{}, fail("type", "must be one of "+strings.Join(Types, ", "))
	}
	out.Type = in.Type

	startsRaw := strings.TrimSpace(in.StartsAt)
	if startsRaw == "" {
		return Input{}, fail("startsAt", "is required")
	}
	starts, err := parseTime("startsAt", startsRaw)
	if err != nil {
		return Input{}, err
	}
	out.StartsAt = starts.Format(TimeLayout)
	if e := strings.TrimSpace(in.EndsAt); e != "" {
		ends, err := parseTime("endsAt", e)
		if err != nil {
			return Input{}, err
		}
		if ends.Before(starts) {
			return Input{}, fail("endsAt", "must not be before startsAt")
		}
		out.EndsAt = ends.Format(TimeLayout)
	}
	if isCreate && starts.Before(now.UTC().Truncate(time.Second)) {
		return Input{}, fail("startsAt", "must not be in the past")
	}

	if out.Address.Street, err = text("address.street", in.Address.Street, 1, maxAddrField, false); err != nil {
		return Input{}, err
	}
	if out.Address.Zip, err = text("address.zip", in.Address.Zip, 1, maxAddrField, false); err != nil {
		return Input{}, err
	}
	if out.Address.City, err = text("address.city", in.Address.City, 1, maxAddrField, false); err != nil {
		return Input{}, err
	}
	if out.Address.Country, err = text("address.country", in.Address.Country, 1, maxAddrField, false); err != nil {
		return Input{}, err
	}

	lat, lng := in.Location.Lat, in.Location.Lng
	if lat == nil {
		return Input{}, fail("location.lat", "is required")
	}
	if !(*lat >= -90 && *lat <= 90) { // also rejects NaN
		return Input{}, fail("location.lat", "must be between -90 and 90")
	}
	if lng == nil {
		return Input{}, fail("location.lng", "is required")
	}
	if !(*lng >= -180 && *lng <= 180) {
		return Input{}, fail("location.lng", "must be between -180 and 180")
	}
	out.Location = LocationInput{Lat: lat, Lng: lng}

	if len(in.Prices) > maxPrices {
		return Input{}, fail("prices", fmt.Sprintf("must have at most %d entries", maxPrices))
	}
	for i, p := range in.Prices {
		f := fmt.Sprintf("prices[%d]", i)
		label, err := text(f+".label", p.Label, 1, maxPriceLabel, false)
		if err != nil {
			return Input{}, err
		}
		cur, err := checkMoney(f, p.Amount, p.Currency)
		if err != nil {
			return Input{}, err
		}
		out.Prices = append(out.Prices, PriceInput{Label: label, Amount: p.Amount, Currency: cur})
	}

	if len(in.Menu) > maxMenu {
		return Input{}, fail("menu", fmt.Sprintf("must have at most %d entries", maxMenu))
	}
	for i, m := range in.Menu {
		f := fmt.Sprintf("menu[%d]", i)
		name, err := text(f+".name", m.Name, 1, maxMenuName, false)
		if err != nil {
			return Input{}, err
		}
		item := MenuItemInput{Name: name}
		if m.Price != nil {
			cur, err := checkMoney(f+".price", m.Price.Amount, m.Price.Currency)
			if err != nil {
				return Input{}, err
			}
			item.Price = &MoneyInput{Amount: m.Price.Amount, Currency: cur}
		}
		out.Menu = append(out.Menu, item)
	}
	return out, nil
}
