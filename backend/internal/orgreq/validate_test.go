package orgreq

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"partyfinder/backend/internal/platform/apierr"
)

func valid() Input {
	return Input{DisplayName: "Party GmbH", Contact: "info@party.de", Note: "hello"}
}

func TestValidate(t *testing.T) {
	multi := func(n int) string { return strings.Repeat("ä", n) }
	// contact of exactly n runes: multibyte local part + "@b.de" (5 runes)
	contactLen := func(n int) string { return multi(n-5) + "@b.de" }
	const badMail = "contact: must be a valid email address"
	tests := []struct {
		name string
		mut  func(*Input)
		want string
	}{
		{"ok", func(i *Input) {}, ""},
		{"name missing", func(i *Input) { i.DisplayName = "" }, "displayName: is required"},
		{"name blank", func(i *Input) { i.DisplayName = "  " }, "displayName: is required"},
		{"name 100 ok", func(i *Input) { i.DisplayName = multi(100) }, ""},
		{"name 101", func(i *Input) { i.DisplayName = multi(101) }, "displayName: must be at most 100 characters"},
		{"name control", func(i *Input) { i.DisplayName = "a\x01b" }, "displayName: must not contain control characters"},
		{"name newline", func(i *Input) { i.DisplayName = "a\nb" }, "displayName: must not contain control characters"},
		{"name tab", func(i *Input) { i.DisplayName = "a\tb" }, "displayName: must not contain control characters"},
		{"contact missing", func(i *Input) { i.Contact = "" }, "contact: is required"},
		{"contact 254 ok", func(i *Input) { i.Contact = contactLen(254) }, ""},
		{"contact 255", func(i *Input) { i.Contact = contactLen(255) }, "contact: must be at most 254 characters"},
		{"contact no at", func(i *Input) { i.Contact = "abc.de" }, badMail},
		{"contact two at", func(i *Input) { i.Contact = "a@b@c.de" }, badMail},
		{"contact empty local", func(i *Input) { i.Contact = "@b.de" }, badMail},
		{"contact domain no dot", func(i *Input) { i.Contact = "a@bde" }, badMail},
		{"contact double dot", func(i *Input) { i.Contact = "a@b..de" }, badMail},
		{"contact leading dot", func(i *Input) { i.Contact = "a@.de" }, badMail},
		{"contact trailing dot", func(i *Input) { i.Contact = "a@de." }, badMail},
		{"contact space", func(i *Input) { i.Contact = "a b@c.de" }, "contact: must not contain whitespace"},
		{"contact inner newline", func(i *Input) { i.Contact = "a@c.de\nx" }, "contact: must not contain control characters"},
		{"note empty ok", func(i *Input) { i.Note = "" }, ""},
		{"note 500 ok", func(i *Input) { i.Note = multi(500) }, ""},
		{"note 501", func(i *Input) { i.Note = multi(501) }, "note: must be at most 500 characters"},
		{"note newline ok", func(i *Input) { i.Note = "a\nb" }, ""},
		{"note CR", func(i *Input) { i.Note = "a\rb" }, "note: must not contain control characters"},
		{"note tab", func(i *Input) { i.Note = "a\tb" }, "note: must not contain control characters"},
		{"first failure wins", func(i *Input) { i.DisplayName = ""; i.Contact = "x" }, "displayName: is required"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			in := valid()
			tc.mut(&in)
			_, err := Validate(in)
			if tc.want == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			var e *apierr.Error
			if !errors.As(err, &e) {
				t.Fatalf("want apierr, got %v", err)
			}
			if e.Message != tc.want {
				t.Fatalf("message = %q, want %q", e.Message, tc.want)
			}
		})
	}
}

func TestValidateTrims(t *testing.T) {
	out, err := Validate(Input{DisplayName: "  Bob \n", Contact: " a@b.de ", Note: "\n hi \n"})
	if err != nil {
		t.Fatal(err)
	}
	if out.DisplayName != "Bob" || out.Contact != "a@b.de" || out.Note != "hi" {
		t.Fatalf("not normalized: %+v", out)
	}
}

func TestDecodeDropsServerFields(t *testing.T) {
	body := `{"displayName":"A","contact":"a@b.de","note":"n","userId":"evil","status":"approved","decidedBy":"x","extra":1}`
	var in Input
	if err := json.Unmarshal([]byte(body), &in); err != nil {
		t.Fatal(err)
	}
	if in != (Input{DisplayName: "A", Contact: "a@b.de", Note: "n"}) {
		t.Fatalf("unexpected input: %+v", in)
	}
}

func TestValidStatus(t *testing.T) {
	for _, s := range []string{StatusPending, StatusApproved, StatusRejected} {
		if !ValidStatus(s) {
			t.Errorf("%s should be valid", s)
		}
	}
	if ValidStatus("") || ValidStatus("done") {
		t.Error("unknown status accepted")
	}
}
