package event

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/apierr"
)

var now = time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)

func f64(v float64) *float64 { return &v }
func i64(v int64) *int64     { return &v }

func valid() Input {
	return Input{
		Title:    "Summer Party",
		Type:     TypeParty,
		StartsAt: "2026-07-18T18:00:00Z",
		Address:  Address{Street: "Main St 1", Zip: "70173", City: "Stuttgart", Country: "DE"},
		Location: LocationInput{Lat: f64(48.77), Lng: f64(9.18)},
	}
}

func TestValidate(t *testing.T) {
	multi := func(n int) string { return strings.Repeat("ä", n) } // multibyte runes
	tests := []struct {
		name   string
		mut    func(*Input)
		create bool
		want   string // expected message; "" = ok
	}{
		{"ok", func(i *Input) {}, true, ""},
		{"title missing", func(i *Input) { i.Title = "" }, true, "title: is required"},
		{"title blank after trim", func(i *Input) { i.Title = "   " }, true, "title: is required"},
		{"title 100 ok", func(i *Input) { i.Title = multi(100) }, true, ""},
		{"title 101 runes", func(i *Input) { i.Title = multi(101) }, true, "title: must be at most 100 characters"},
		{"title control char", func(i *Input) { i.Title = "a\tb" }, true, "title: must not contain control characters"},
		{"description 2000 ok", func(i *Input) { i.Description = multi(2000) }, true, ""},
		{"description 2001", func(i *Input) { i.Description = multi(2001) }, true, "description: must be at most 2000 characters"},
		{"description newline ok", func(i *Input) { i.Description = "a\nb" }, true, ""},
		{"description CR rejected", func(i *Input) { i.Description = "a\r\nb" }, true, "description: must not contain control characters"},
		{"description NUL", func(i *Input) { i.Description = "a\x00b" }, true, "description: must not contain control characters"},
		{"type bad", func(i *Input) { i.Type = "rave" }, true, "type: must be one of party, festival, concert, street_fest, club, other"},
		{"type missing", func(i *Input) { i.Type = "" }, true, "type: must be one of party, festival, concert, street_fest, club, other"},
		{"startsAt missing", func(i *Input) { i.StartsAt = "" }, true, "startsAt: is required"},
		{"startsAt no timezone", func(i *Input) { i.StartsAt = "2026-07-18T18:00:00" }, true, "startsAt: must be RFC 3339 with timezone, e.g. 2026-07-18T18:00:00Z"},
		{"startsAt garbage", func(i *Input) { i.StartsAt = "tomorrow" }, true, "startsAt: must be RFC 3339 with timezone, e.g. 2026-07-18T18:00:00Z"},
		{"endsAt no timezone", func(i *Input) { i.EndsAt = "2026-07-18T20:00:00" }, true, "endsAt: must be RFC 3339 with timezone, e.g. 2026-07-18T18:00:00Z"},
		{"endsAt before startsAt", func(i *Input) { i.EndsAt = "2026-07-18T17:59:59Z" }, true, "endsAt: must not be before startsAt"},
		{"endsAt equals startsAt", func(i *Input) { i.EndsAt = i.StartsAt }, true, ""},
		{"startsAt past on create", func(i *Input) { i.StartsAt = "2026-06-30T00:00:00Z" }, true, "startsAt: must not be in the past"},
		{"startsAt past on update ok", func(i *Input) { i.StartsAt = "2026-06-30T00:00:00Z" }, false, ""},
		{"startsAt equal now on create ok", func(i *Input) { i.StartsAt = "2026-07-01T12:00:00Z" }, true, ""},
		{"street missing", func(i *Input) { i.Address.Street = "" }, true, "address.street: is required"},
		{"zip blank", func(i *Input) { i.Address.Zip = " " }, true, "address.zip: is required"},
		{"city missing", func(i *Input) { i.Address.City = "" }, true, "address.city: is required"},
		{"country too long", func(i *Input) { i.Address.Country = multi(101) }, true, "address.country: must be at most 100 characters"},
		{"lat missing", func(i *Input) { i.Location.Lat = nil }, true, "location.lat: is required"},
		{"lng missing", func(i *Input) { i.Location.Lng = nil }, true, "location.lng: is required"},
		{"lat 0 ok", func(i *Input) { i.Location.Lat = f64(0) }, true, ""},
		{"lat 90.1", func(i *Input) { i.Location.Lat = f64(90.1) }, true, "location.lat: must be between -90 and 90"},
		{"lat -90.1", func(i *Input) { i.Location.Lat = f64(-90.1) }, true, "location.lat: must be between -90 and 90"},
		{"lng 180.1", func(i *Input) { i.Location.Lng = f64(180.1) }, true, "location.lng: must be between -180 and 180"},
		{"lng -180 ok", func(i *Input) { i.Location.Lng = f64(-180) }, true, ""},
		{"21 prices", func(i *Input) {
			for n := 0; n < 21; n++ {
				i.Prices = append(i.Prices, PriceInput{Label: "x", Amount: i64(1), Currency: "EUR"})
			}
		}, true, "prices: must have at most 20 entries"},
		{"price label missing", func(i *Input) {
			i.Prices = []PriceInput{{Label: "a", Amount: i64(1), Currency: "EUR"}, {Label: "b", Amount: i64(1), Currency: "EUR"}, {Label: " ", Amount: i64(1), Currency: "EUR"}}
		}, true, "prices[2].label: is required"},
		{"price label 51", func(i *Input) {
			i.Prices = []PriceInput{{Label: multi(51), Amount: i64(1), Currency: "EUR"}}
		}, true, "prices[0].label: must be at most 50 characters"},
		{"price amount missing", func(i *Input) { i.Prices = []PriceInput{{Label: "a", Currency: "EUR"}} }, true, "prices[0].amount: is required"},
		{"price negative", func(i *Input) { i.Prices = []PriceInput{{Label: "a", Amount: i64(-1), Currency: "EUR"}} }, true, "prices[0].amount: must be an integer between 0 and 10000000"},
		{"price 10000001", func(i *Input) { i.Prices = []PriceInput{{Label: "a", Amount: i64(10_000_001), Currency: "EUR"}} }, true, "prices[0].amount: must be an integer between 0 and 10000000"},
		{"price 10000000 ok", func(i *Input) { i.Prices = []PriceInput{{Label: "a", Amount: i64(10_000_000), Currency: "EUR"}} }, true, ""},
		{"price USD", func(i *Input) { i.Prices = []PriceInput{{Label: "a", Amount: i64(1), Currency: "USD"}} }, true, "prices[0].currency: must be EUR"},
		{"101 menu items", func(i *Input) {
			for n := 0; n < 101; n++ {
				i.Menu = append(i.Menu, MenuItemInput{Name: "x"})
			}
		}, true, "menu: must have at most 100 entries"},
		{"menu name missing", func(i *Input) { i.Menu = []MenuItemInput{{Name: ""}} }, true, "menu[0].name: is required"},
		{"menu name 101", func(i *Input) { i.Menu = []MenuItemInput{{Name: multi(101)}} }, true, "menu[0].name: must be at most 100 characters"},
		{"menu price ok", func(i *Input) {
			i.Menu = []MenuItemInput{{Name: "Beer", Price: &MoneyInput{Amount: i64(350), Currency: "EUR"}}}
		}, true, ""},
		{"menu price USD", func(i *Input) {
			i.Menu = []MenuItemInput{{Name: "Beer", Price: &MoneyInput{Amount: i64(350), Currency: "USD"}}}
		}, true, "menu[0].price.currency: must be EUR"},
		{"menu price negative", func(i *Input) {
			i.Menu = []MenuItemInput{{Name: "Beer", Price: &MoneyInput{Amount: i64(-5), Currency: "EUR"}}}
		}, true, "menu[0].price.amount: must be an integer between 0 and 10000000"},
		{"menu price amount missing", func(i *Input) {
			i.Menu = []MenuItemInput{{Name: "Beer", Price: &MoneyInput{Currency: "EUR"}}}
		}, true, "menu[0].price.amount: is required"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			in := valid()
			tc.mut(&in)
			_, err := Validate(in, now, tc.create)
			if tc.want == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			var ae *apierr.Error
			if !errors.As(err, &ae) {
				t.Fatalf("want *apierr.Error, got %T (%v)", err, err)
			}
			if ae.Status != 400 || ae.Code != "VALIDATION_ERROR" {
				t.Errorf("status/code = %d/%s", ae.Status, ae.Code)
			}
			if ae.Message != tc.want {
				t.Errorf("message = %q, want %q", ae.Message, tc.want)
			}
		})
	}
}

func TestValidateNormalizes(t *testing.T) {
	in := valid()
	in.Title = "  Party  "
	in.Description = "  hi\nthere  "
	in.StartsAt = "2026-07-18T18:00:00+02:00"
	in.EndsAt = " 2026-07-18T23:30:00-01:00 "
	in.Address.City = "\tStuttgart "[1:] // leading tab removed above; trailing space remains
	in.Prices = []PriceInput{{Label: " Door ", Amount: i64(500), Currency: "EUR"}}
	in.Menu = []MenuItemInput{{Name: " Beer "}}
	out, err := Validate(in, now, true)
	if err != nil {
		t.Fatal(err)
	}
	if out.Title != "Party" || out.Description != "hi\nthere" || out.Address.City != "Stuttgart" ||
		out.Prices[0].Label != "Door" || out.Menu[0].Name != "Beer" {
		t.Errorf("not trimmed: %+v", out)
	}
	if out.StartsAt != "2026-07-18T16:00:00Z" {
		t.Errorf("startsAt = %q", out.StartsAt)
	}
	if out.EndsAt != "2026-07-19T00:30:00Z" {
		t.Errorf("endsAt = %q", out.EndsAt)
	}
}

func TestInputDecodeDropsServerFields(t *testing.T) {
	body := `{"id":"x","organizerId":"o","status":"deleted","imageKeys":["a"],"createdAt":"c","updatedAt":"u","bogus":1,
	"title":"T","type":"club","startsAt":"2026-07-18T18:00:00Z",
	"address":{"street":"s","zip":"z","city":"c","country":"DE"},"location":{"lat":0,"lng":0}}`
	var in Input
	if err := json.Unmarshal([]byte(body), &in); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(in)
	for _, k := range []string{"id", "organizerId", "status", "createdAt", "updatedAt", "bogus"} {
		if strings.Contains(string(b), `"`+k+`"`) {
			t.Errorf("Input carries server-owned field %q: %s", k, b)
		}
	}
	// changed by 007: imageKeys is now decoded.
	if in.ImageKeys == nil || len(*in.ImageKeys) != 1 || (*in.ImageKeys)[0] != "a" {
		t.Errorf("imageKeys not decoded: %+v", in.ImageKeys)
	}
	var none Input
	if err := json.Unmarshal([]byte(`{"imageKeys":null}`), &none); err != nil || none.ImageKeys != nil {
		t.Errorf("null imageKeys must decode to nil: %v %+v", err, none.ImageKeys)
	}
	if in.Title != "T" || in.Location.Lat == nil || *in.Location.Lat != 0 {
		t.Errorf("client fields lost: %+v", in)
	}
	if _, err := Validate(in, now, true); err != nil {
		t.Errorf("lat/lng 0 must be valid: %v", err)
	}
}

func TestInputDecodeFloatAmountFails(t *testing.T) {
	var p PriceInput
	if err := json.Unmarshal([]byte(`{"label":"a","amount":10.5,"currency":"EUR"}`), &p); err == nil {
		t.Fatal("expected decode error for non-integer amount")
	}
}

func TestValidateImageKeys(t *testing.T) {
	const sub = "user-1"
	const ulid = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
	k := func(id, ext string) string { return "images/" + sub + "/" + id + "." + ext }
	good := k(ulid, "jpg")
	five := []string{
		k("01ARZ3NDEKTSV4RRFFQ69G5FA0", "jpg"), k("01ARZ3NDEKTSV4RRFFQ69G5FA1", "png"),
		k("01ARZ3NDEKTSV4RRFFQ69G5FA2", "webp"), k("01ARZ3NDEKTSV4RRFFQ69G5FA3", "jpg"),
		k("01ARZ3NDEKTSV4RRFFQ69G5FA4", "jpg"),
	}
	tests := []struct {
		name string
		keys []string
		sub  string
		ok   bool
	}{
		{"nil", nil, sub, true},
		{"empty", []string{}, sub, true},
		{"one", []string{good}, sub, true},
		{"five", five, sub, true},
		{"six", append(append([]string{}, five...), k("01ARZ3NDEKTSV4RRFFQ69G5FA5", "jpg")), sub, false},
		{"duplicate", []string{good, good}, sub, false},
		{"empty string", []string{""}, sub, false},
		{"gif", []string{k(ulid, "gif")}, sub, false},
		{"upper JPG", []string{k(ulid, "JPG")}, sub, false},
		{"lowercase ulid", []string{k(strings.ToLower(ulid), "jpg")}, sub, false},
		{"ulid with I", []string{k("01ARZ3NDEKTSV4RRFFQ69G5FAI", "jpg")}, sub, false},
		{"ulid with L", []string{k("01ARZ3NDEKTSV4RRFFQ69G5FAL", "jpg")}, sub, false},
		{"ulid with O", []string{k("01ARZ3NDEKTSV4RRFFQ69G5FAO", "jpg")}, sub, false},
		{"ulid with U", []string{k("01ARZ3NDEKTSV4RRFFQ69G5FAU", "jpg")}, sub, false},
		{"25 chars", []string{k(ulid[:25], "jpg")}, sub, false},
		{"27 chars", []string{k(ulid+"A", "jpg")}, sub, false},
		{"other user", []string{"images/other/" + ulid + ".jpg"}, sub, false},
		{"traversal", []string{"images/" + sub + "/../x.jpg"}, sub, false},
		{"no prefix", []string{sub + "/" + ulid + ".jpg"}, sub, false},
		{"meta sub literal", []string{"images/a.b+c/" + ulid + ".jpg"}, "a.b+c", true},
		{"meta sub no regex match", []string{"images/aXb+c/" + ulid + ".jpg"}, "a.b+c", false},
		{"meta sub plus", []string{"images/aXbbc/" + ulid + ".jpg"}, "a.b+c", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateImageKeys(tt.keys, tt.sub)
			if tt.ok && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if !tt.ok {
				if err == nil {
					t.Fatal("expected error")
				}
				var ae *apierr.Error
				if errors.As(err, &ae) && !strings.HasPrefix(ae.Message, "imageKeys: ") {
					t.Errorf("message = %q", ae.Message)
				}
			}
		})
	}
}
