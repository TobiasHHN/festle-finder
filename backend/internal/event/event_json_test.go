package event

import (
	"encoding/json"
	"strings"
	"testing"
)

func sampleEvent() Event {
	return Event{
		ID: "E001", OrganizerID: "alice", Status: StatusPublished,
		Title: "Party", Type: "party", StartsAt: "2026-12-01T20:00:00Z",
		CreatedAt: "2026-11-01T10:00:00Z", UpdatedAt: "2026-11-01T10:00:00Z",
	}
}

// AC-9: deletedAt is exposed only on deleted events; deletedBy never.
func TestEventJSONDeletedFields(t *testing.T) {
	pub := sampleEvent()
	b, err := json.Marshal(pub)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "deletedAt") || strings.Contains(string(b), "deletedBy") {
		t.Fatalf("published JSON leaks deleted fields: %s", b)
	}

	del := sampleEvent()
	del.Status = StatusDeleted
	del.DeletedAt = "2026-11-02T09:00:00Z"
	del.DeletedBy = "admin-sub"
	b, err = json.Marshal(del)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if m["status"] != "deleted" || m["deletedAt"] != "2026-11-02T09:00:00Z" {
		t.Fatalf("deleted JSON missing status/deletedAt: %s", b)
	}
	if _, ok := m["deletedBy"]; ok || strings.Contains(string(b), "admin-sub") {
		t.Fatalf("deletedBy must never be serialized: %s", b)
	}
}

func TestEventItemRoundTripDeletedFields(t *testing.T) {
	e := sampleEvent()
	e.Status = StatusDeleted
	e.DeletedAt = "2026-11-02T09:00:00Z"
	e.DeletedBy = "admin-sub"
	it, err := toItem(e)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := it["deletedAt"]; !ok {
		t.Fatal("item lacks deletedAt")
	}
	if _, ok := it["deletedBy"]; !ok {
		t.Fatal("item lacks deletedBy")
	}
	got, err := fromItem(it)
	if err != nil {
		t.Fatal(err)
	}
	if got.DeletedAt != e.DeletedAt || got.DeletedBy != e.DeletedBy {
		t.Fatalf("round-trip lost fields: %+v", got)
	}

	pub, err := toItem(sampleEvent())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := pub["deletedAt"]; ok {
		t.Fatal("published item must omit deletedAt")
	}
	if _, ok := pub["deletedBy"]; ok {
		t.Fatal("published item must omit deletedBy")
	}
}
