//go:build emulator

package emulatortest

import (
	"context"
	"net/url"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// Feature 017, AC-9: profile (016), organizer request and approval (008), admin delete (009)
// against the emulator, with the state checked directly in Cognito and DynamoDB.

const flValidULID = "01ARZ3NDEKTSV4RRFFQ69G5FAV"

// flItem reads one item straight from the table (strongly consistent). nil means absent.
func flItem(t *testing.T, pk, sk string) map[string]ddbtypes.AttributeValue {
	t.Helper()
	out, err := ddbc.GetItem(context.Background(), &dynamodb.GetItemInput{
		TableName:      aws.String(res.Table),
		ConsistentRead: aws.Bool(true),
		Key: map[string]ddbtypes.AttributeValue{
			"PK": &ddbtypes.AttributeValueMemberS{Value: pk},
			"SK": &ddbtypes.AttributeValueMemberS{Value: sk},
		},
	})
	if err != nil {
		t.Fatalf("GetItem %s/%s: %v", pk, sk, err)
	}
	if len(out.Item) == 0 {
		return nil
	}
	return out.Item
}

// flStr returns a string attribute and whether it is present as a string.
func flStr(it map[string]ddbtypes.AttributeValue, name string) (string, bool) {
	v, ok := it[name].(*ddbtypes.AttributeValueMemberS)
	if !ok {
		return "", false
	}
	return v.Value, true
}

func flWantAttr(t *testing.T, it map[string]ddbtypes.AttributeValue, name, want string) {
	t.Helper()
	if it == nil {
		t.Fatalf("item missing, wanted %s=%q", name, want)
	}
	if got, ok := flStr(it, name); !ok || got != want {
		t.Errorf("item attribute %s = %q (present %v), want %q", name, got, ok, want)
	}
}

func flWantAbsent(t *testing.T, it map[string]ddbtypes.AttributeValue, name string) {
	t.Helper()
	if _, ok := it[name]; ok {
		t.Errorf("item attribute %s must be absent, got %v", name, it[name])
	}
}

// flCleanup removes the given table items when the test ends (best effort).
func flCleanup(t *testing.T, pk, sk string) {
	t.Cleanup(func() {
		_, _ = ddbc.DeleteItem(context.Background(), &dynamodb.DeleteItemInput{
			TableName: aws.String(res.Table),
			Key: map[string]ddbtypes.AttributeValue{
				"PK": &ddbtypes.AttributeValueMemberS{Value: pk},
				"SK": &ddbtypes.AttributeValueMemberS{Value: sk},
			},
		})
	})
}

// flGroups lists the Cognito groups of a user in the emulated User Pool, asked the same way the
// backend addresses the user (by sub).
func flGroups(t *testing.T, sub string) []string {
	t.Helper()
	out, err := cogc.AdminListGroupsForUser(context.Background(), &cognitoidentityprovider.AdminListGroupsForUserInput{
		UserPoolId: aws.String(res.UserPoolID), Username: aws.String(sub),
	})
	if err != nil {
		t.Fatalf("AdminListGroupsForUser(%s): %v", sub, err)
	}
	var names []string
	for _, g := range out.Groups {
		names = append(names, aws.ToString(g.GroupName))
	}
	return names
}

func flHas(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

type flProfile struct {
	ID, FirstName, LastName, CreatedAt, UpdatedAt string
}

type flOrgReq struct {
	UserID      string  `json:"userId"`
	DisplayName string  `json:"displayName"`
	Contact     string  `json:"contact"`
	Note        string  `json:"note"`
	Status      string  `json:"status"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
	DecidedBy   *string `json:"decidedBy"`
	DecidedAt   *string `json:"decidedAt"`
}

type flEvent struct {
	ID          string `json:"id"`
	OrganizerID string `json:"organizerId"`
	Status      string `json:"status"`
	Title       string `json:"title"`
	Type        string `json:"type"`
	DeletedAt   string `json:"deletedAt"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
	Address     struct {
		City string `json:"city"`
	} `json:"address"`
}

// ---------------------------------------------------------------------------------------------
// Profile (016)

func TestFlowProfile(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	flCleanup(t, "USER#"+sub, "PROFILE")
	me := asViewer(sub)

	// AC-6: no profile yet
	assertError(t, call(t, "GET", "/me/profile", me, nil), 404, "PROFILE_NOT_FOUND")

	// AC-1: create. Identity fields in the body are ignored (AC-3).
	r := call(t, "POST", "/users", me, map[string]any{
		"firstName": "  Anna ", "lastName": "Beispiel", "id": "someone-else", "role": "admin",
	})
	if r.Status != 201 {
		t.Fatalf("POST /users = %d, want 201: %s", r.Status, r.Body)
	}
	var p flProfile
	r.decode(t, &p)
	if p.ID != sub || p.FirstName != "Anna" || p.LastName != "Beispiel" {
		t.Fatalf("created profile = %+v, want id=%s Anna Beispiel (trimmed)", p, sub)
	}
	if p.CreatedAt == "" || p.UpdatedAt == "" {
		t.Errorf("timestamps missing: %+v", p)
	}

	it := flItem(t, "USER#"+sub, "PROFILE")
	flWantAttr(t, it, "firstName", "Anna")
	flWantAttr(t, it, "lastName", "Beispiel")
	flWantAttr(t, it, "createdAt", p.CreatedAt)
	if flItem(t, "USER#someone-else", "PROFILE") != nil {
		t.Errorf("a profile was stored under the id from the body")
	}

	// AC-2: second call returns the existing profile, nothing is overwritten
	r = call(t, "POST", "/users", me, map[string]any{"firstName": "Other", "lastName": "Name"})
	if r.Status != 200 {
		t.Fatalf("second POST /users = %d, want 200: %s", r.Status, r.Body)
	}
	var again flProfile
	r.decode(t, &again)
	if again != p {
		t.Errorf("second call returned %+v, want the existing %+v", again, p)
	}
	flWantAttr(t, flItem(t, "USER#"+sub, "PROFILE"), "firstName", "Anna")

	// AC-5: read own profile
	r = call(t, "GET", "/me/profile", me, nil)
	if r.Status != 200 {
		t.Fatalf("GET /me/profile = %d: %s", r.Status, r.Body)
	}
	var got flProfile
	r.decode(t, &got)
	if got != p {
		t.Errorf("GET /me/profile = %+v, want %+v", got, p)
	}

	// AC-9: another user does not see it
	other := newUser(t, res.UserPoolID)
	assertError(t, call(t, "GET", "/me/profile", asViewer(other), nil), 404, "PROFILE_NOT_FOUND")
}

func TestFlowProfileRejections(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	flCleanup(t, "USER#"+sub, "PROFILE")
	me := asViewer(sub)

	// AC-4: validation, nothing stored
	assertError(t, call(t, "POST", "/users", me, map[string]any{"firstName": "", "lastName": "X"}), 400, "VALIDATION_ERROR")
	assertError(t, call(t, "POST", "/users", me, map[string]any{"firstName": "A", "lastName": strings.Repeat("x", 51)}), 400, "VALIDATION_ERROR")
	assertError(t, call(t, "POST", "/users", me, []byte("{not json")), 400, "VALIDATION_ERROR")
	if flItem(t, "USER#"+sub, "PROFILE") != nil {
		t.Errorf("an invalid request stored a profile")
	}
	// AC-7: no token
	assertError(t, call(t, "POST", "/users", anonymous(), map[string]any{"firstName": "A", "lastName": "B"}), 401, "UNAUTHORIZED")
	assertError(t, call(t, "GET", "/me/profile", anonymous(), nil), 401, "UNAUTHORIZED")
	// AC-8: admin tokens
	adm := asAdmin(newUser(t, res.AdminPoolID))
	assertError(t, call(t, "POST", "/users", adm, map[string]any{"firstName": "A", "lastName": "B"}), 403, "FORBIDDEN")
	assertError(t, call(t, "GET", "/me/profile", adm, nil), 403, "FORBIDDEN")
}

// ---------------------------------------------------------------------------------------------
// Organizer request and approval (008)

func TestFlowOrganizerApproval(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	adminSub := newUser(t, res.AdminPoolID)
	flCleanup(t, "USER#"+sub, "ORGREQ")
	viewer, admin := asViewer(sub), asAdmin(adminSub)

	if g := flGroups(t, sub); flHas(g, "creator") {
		t.Fatalf("new user is already in groups %v", g)
	}
	assertError(t, call(t, "GET", "/me/organizer-request", viewer, nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")

	// AC-1: create
	body := map[string]any{
		"displayName": "Club " + uniqueID("org"), "contact": uniqueID("c") + "@example.test", "note": "please",
		"userId": "other", "status": "approved",
	}
	r := call(t, "POST", "/organizer-requests", viewer, body)
	if r.Status != 201 {
		t.Fatalf("POST /organizer-requests = %d, want 201: %s", r.Status, r.Body)
	}
	var req flOrgReq
	r.decode(t, &req)
	if req.UserID != sub || req.Status != "pending" || req.DisplayName != body["displayName"] ||
		req.Contact != body["contact"] || req.Note != "please" || req.CreatedAt == "" || req.CreatedAt != req.UpdatedAt ||
		req.DecidedBy != nil || req.DecidedAt != nil {
		t.Fatalf("created request = %+v", req)
	}
	it := flItem(t, "USER#"+sub, "ORGREQ")
	flWantAttr(t, it, "status", "pending")
	flWantAttr(t, it, "GSI2PK", "ORGREQ#pending")
	flWantAttr(t, it, "GSI2SK", req.CreatedAt)

	// AC-3: duplicate while pending, AC-6: own status
	assertError(t, call(t, "POST", "/organizer-requests", viewer, body), 409, "REQUEST_PENDING")
	r = call(t, "GET", "/me/organizer-request", viewer, nil)
	var mine flOrgReq
	if r.Status != 200 {
		t.Fatalf("GET /me/organizer-request = %d: %s", r.Status, r.Body)
	}
	r.decode(t, &mine)
	if mine != req {
		t.Errorf("GET /me/organizer-request = %+v", mine)
	}

	// AC-13: roles. Viewer and creator cannot decide; the admin cannot request.
	approve := "/admin/organizer-requests/" + sub + "/approve"
	assertError(t, call(t, "POST", approve, viewer, nil), 403, "FORBIDDEN")
	assertError(t, call(t, "POST", approve, asCreator(newUser(t, res.UserPoolID)), nil), 403, "FORBIDDEN")
	assertError(t, call(t, "POST", approve, anonymous(), nil), 401, "UNAUTHORIZED")
	assertError(t, call(t, "GET", "/admin/organizer-requests", viewer, nil), 403, "FORBIDDEN")
	assertError(t, call(t, "POST", "/organizer-requests", admin, body), 403, "FORBIDDEN")
	if g := flGroups(t, sub); flHas(g, "creator") {
		t.Fatalf("a rejected approve attempt added the user to groups %v", g)
	}
	flWantAttr(t, flItem(t, "USER#"+sub, "ORGREQ"), "status", "pending")

	// AC-7: the admin sees the request in the pending list (paged by cursor until found)
	if !flListed(t, admin, "pending", sub) {
		t.Errorf("request of %s not in the pending list", sub)
	}

	// AC-10: unknown user
	assertError(t, call(t, "POST", "/admin/organizer-requests/"+newUser(t, res.UserPoolID)+"/approve", admin, nil), 404, "ORGANIZER_REQUEST_NOT_FOUND")

	// AC-8: approve
	r = call(t, "POST", approve, admin, nil)
	if r.Status != 200 {
		t.Fatalf("approve = %d, want 200: %s", r.Status, r.Body)
	}
	var done flOrgReq
	r.decode(t, &done)
	if done.UserID != sub || done.Status != "approved" || done.DecidedBy == nil || *done.DecidedBy != adminSub ||
		done.DecidedAt == nil || *done.DecidedAt != done.UpdatedAt || done.CreatedAt != req.CreatedAt {
		t.Fatalf("approved request = %+v (admin %s)", done, adminSub)
	}
	// member of the creator group in the emulated pool
	if g := flGroups(t, sub); !flHas(g, "creator") {
		t.Fatalf("after approval the user is in groups %v, want creator", g)
	}
	it = flItem(t, "USER#"+sub, "ORGREQ")
	flWantAttr(t, it, "status", "approved")
	flWantAttr(t, it, "GSI2PK", "ORGREQ#approved")
	flWantAttr(t, it, "decidedBy", adminSub)
	flWantAttr(t, it, "decidedAt", *done.DecidedAt)
	if !flListed(t, admin, "approved", sub) || flListed(t, admin, "pending", sub) {
		t.Errorf("request must be in the approved list and no longer in the pending list")
	}

	// AC-10 / AC-3 / AC-5: second decision, duplicate request, request as creator
	assertError(t, call(t, "POST", approve, admin, nil), 409, "REQUEST_NOT_PENDING")
	assertError(t, call(t, "POST", "/organizer-requests", viewer, body), 409, "ALREADY_APPROVED")
	assertError(t, call(t, "POST", "/organizer-requests", asCreator(sub), body), 409, "ALREADY_APPROVED")
}

func flListed(t *testing.T, admin identity, status, sub string) bool {
	t.Helper()
	cursor := ""
	for page := 0; page < 200; page++ {
		path := "/admin/organizer-requests?limit=100&status=" + status
		if cursor != "" {
			path += "&cursor=" + url.QueryEscape(cursor)
		}
		r := call(t, "GET", path, admin, nil)
		if r.Status != 200 {
			t.Fatalf("GET %s = %d: %s", path, r.Status, r.Body)
		}
		var l struct {
			Items      []flOrgReq `json:"items"`
			NextCursor *string    `json:"nextCursor"`
		}
		r.decode(t, &l)
		for _, it := range l.Items {
			if it.Status != status {
				t.Fatalf("list status=%s contains a %s request", status, it.Status)
			}
			if it.UserID == sub {
				return true
			}
		}
		if l.NextCursor == nil {
			return false
		}
		cursor = *l.NextCursor
	}
	t.Fatalf("list %s did not end after 200 pages", status)
	return false
}

func TestFlowOrganizerReject(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	adminSub := newUser(t, res.AdminPoolID)
	flCleanup(t, "USER#"+sub, "ORGREQ")
	viewer, admin := asViewer(sub), asAdmin(adminSub)
	body := map[string]any{"displayName": "Club " + uniqueID("rej"), "contact": uniqueID("c") + "@example.test"}

	assertError(t, call(t, "POST", "/organizer-requests", viewer, map[string]any{"displayName": "X", "contact": "nope"}), 400, "VALIDATION_ERROR")
	if r := call(t, "POST", "/organizer-requests", viewer, body); r.Status != 201 {
		t.Fatalf("create = %d: %s", r.Status, r.Body)
	}
	r := call(t, "POST", "/admin/organizer-requests/"+sub+"/reject", admin, nil)
	if r.Status != 200 {
		t.Fatalf("reject = %d: %s", r.Status, r.Body)
	}
	var rej flOrgReq
	r.decode(t, &rej)
	if rej.Status != "rejected" || rej.DecidedBy == nil || *rej.DecidedBy != adminSub {
		t.Fatalf("rejected request = %+v", rej)
	}
	flWantAttr(t, flItem(t, "USER#"+sub, "ORGREQ"), "GSI2PK", "ORGREQ#rejected")
	if g := flGroups(t, sub); flHas(g, "creator") {
		t.Fatalf("reject added the user to groups %v", g)
	}
	// AC-4: a rejected user may ask again
	r = call(t, "POST", "/organizer-requests", viewer, body)
	if r.Status != 201 {
		t.Fatalf("re-request = %d, want 201: %s", r.Status, r.Body)
	}
	var again flOrgReq
	r.decode(t, &again)
	if again.Status != "pending" || again.DecidedBy != nil || again.DecidedAt != nil {
		t.Errorf("re-requested = %+v, want pending without decision", again)
	}
	flWantAttr(t, flItem(t, "USER#"+sub, "ORGREQ"), "GSI2PK", "ORGREQ#pending")
}

// ---------------------------------------------------------------------------------------------
// Admin delete (009), after the approval flow so the organizer is a real creator.

func flSearchIDs(t *testing.T, city string) []string {
	t.Helper()
	q := url.Values{"lat": {"52.52"}, "lng": {"13.405"}, "radiusKm": {"5"}, "city": {city}, "limit": {"50"}}
	r := call(t, "GET", "/events?"+q.Encode(), anonymous(), nil)
	if r.Status != 200 {
		t.Fatalf("GET /events = %d: %s", r.Status, r.Body)
	}
	var l struct {
		Items []flEvent `json:"items"`
	}
	r.decode(t, &l)
	var ids []string
	for _, e := range l.Items {
		ids = append(ids, e.ID)
	}
	return ids
}

func TestFlowAdminDelete(t *testing.T) {
	ownerSub := newUser(t, res.UserPoolID)
	adminSub := newUser(t, res.AdminPoolID)
	flCleanup(t, "USER#"+ownerSub, "ORGREQ")
	admin := asAdmin(adminSub)

	// the owner becomes a creator through the real approval flow
	if r := call(t, "POST", "/organizer-requests", asViewer(ownerSub), map[string]any{
		"displayName": "Club " + uniqueID("del"), "contact": uniqueID("c") + "@example.test",
	}); r.Status != 201 {
		t.Fatalf("request = %d: %s", r.Status, r.Body)
	}
	if r := call(t, "POST", "/admin/organizer-requests/"+ownerSub+"/approve", admin, nil); r.Status != 200 {
		t.Fatalf("approve = %d: %s", r.Status, r.Body)
	}
	if !flHas(flGroups(t, ownerSub), "creator") {
		t.Fatalf("owner not in creator group after approval")
	}
	owner := asCreator(ownerSub)

	city := uniqueID("flowcity")
	payload := validEvent(uniqueID("del"))
	payload["address"] = map[string]any{"street": "Teststrasse 1", "zip": "10115", "city": city, "country": "DE"}
	r := call(t, "POST", "/events", owner, payload)
	if r.Status != 201 {
		t.Fatalf("POST /events = %d: %s", r.Status, r.Body)
	}
	var ev flEvent
	r.decode(t, &ev)
	if ev.ID == "" || ev.OrganizerID != ownerSub || ev.Status != "published" {
		t.Fatalf("created event = %+v", ev)
	}
	flCleanup(t, "EVENT#"+ev.ID, "META")
	path := "/events/" + ev.ID

	// a second event of the same owner stays untouched
	r = call(t, "POST", "/events", owner, payload)
	if r.Status != 201 {
		t.Fatalf("second POST /events = %d: %s", r.Status, r.Body)
	}
	var keep flEvent
	r.decode(t, &keep)
	flCleanup(t, "EVENT#"+keep.ID, "META")

	// before the delete: public details, search and the stored item
	if r := call(t, "GET", path, anonymous(), nil); r.Status != 200 {
		t.Fatalf("GET %s = %d: %s", path, r.Status, r.Body)
	}
	if ids := flSearchIDs(t, city); !flHas(ids, ev.ID) || !flHas(ids, keep.ID) {
		t.Fatalf("before the delete, search returned %v, want %s and %s", ids, ev.ID, keep.ID)
	}
	before := flItem(t, "EVENT#"+ev.ID, "META")
	if before == nil {
		t.Fatalf("event item missing before the delete")
	}
	flWantAttr(t, before, "status", "published")
	if _, ok := flStr(before, "GSI1PK"); !ok {
		t.Fatalf("published item has no GSI1PK")
	}
	title, _ := flStr(before, "title")

	// AC-7: wrong roles get 403, nothing changes
	del := "/admin/events/" + ev.ID
	assertError(t, call(t, "DELETE", del, asViewer(newUser(t, res.UserPoolID)), nil), 403, "FORBIDDEN")
	assertError(t, call(t, "DELETE", del, owner, nil), 403, "FORBIDDEN")
	assertError(t, call(t, "DELETE", del, anonymous(), nil), 401, "UNAUTHORIZED")
	assertError(t, call(t, "DELETE", "/admin/events/not-a-ulid", admin, nil), 400, "VALIDATION_ERROR")
	assertError(t, call(t, "DELETE", "/admin/events/"+flValidULID, admin, nil), 404, "EVENT_NOT_FOUND")
	flWantAttr(t, flItem(t, "EVENT#"+ev.ID, "META"), "status", "published")

	// AC-1: soft delete
	r = call(t, "DELETE", del, admin, nil)
	if r.Status != 204 || len(r.Body) != 0 {
		t.Fatalf("admin delete = %d body %q, want 204 with no body", r.Status, r.Body)
	}

	// the item is kept with its fields, status deleted, audit fields set
	after := flItem(t, "EVENT#"+ev.ID, "META")
	if after == nil {
		t.Fatalf("the event item is gone, a soft delete must keep it")
	}
	flWantAttr(t, after, "status", "deleted")
	flWantAttr(t, after, "deletedBy", adminSub)
	flWantAttr(t, after, "title", title)
	flWantAttr(t, after, "organizerId", ownerSub)
	flWantAttr(t, after, "createdAt", ev.CreatedAt)
	deletedAt, ok := flStr(after, "deletedAt")
	if !ok || deletedAt == "" {
		t.Errorf("deletedAt missing")
	}
	flWantAttr(t, after, "updatedAt", deletedAt)
	// AC-2: out of the sparse geo index, owner index kept
	flWantAbsent(t, after, "GSI1PK")
	flWantAbsent(t, after, "GSI1SK")
	if _, ok := flStr(after, "GSI2PK"); !ok {
		t.Errorf("GSI2PK must be kept")
	}

	// gone from search and details, the other event stays
	ids := flSearchIDs(t, city)
	if flHas(ids, ev.ID) || !flHas(ids, keep.ID) {
		t.Errorf("after the delete, search returned %v, want only %s", ids, keep.ID)
	}
	assertError(t, call(t, "GET", path, anonymous(), nil), 404, "EVENT_NOT_FOUND")

	// AC-4: second delete is 404 and keeps the first audit values
	assertError(t, call(t, "DELETE", del, admin, nil), 404, "EVENT_NOT_FOUND")
	flWantAttr(t, flItem(t, "EVENT#"+ev.ID, "META"), "deletedAt", deletedAt)
	flWantAttr(t, flItem(t, "EVENT#"+ev.ID, "META"), "deletedBy", adminSub)

	// AC-8: owner routes see no event
	assertError(t, call(t, "PUT", path, owner, payload), 404, "EVENT_NOT_FOUND")
	assertError(t, call(t, "DELETE", path, owner, nil), 404, "EVENT_NOT_FOUND")

	// AC-9: the owner still sees it in the list, deletedBy is never returned
	r = call(t, "GET", "/me/events?limit=100", owner, nil)
	if r.Status != 200 {
		t.Fatalf("GET /me/events = %d: %s", r.Status, r.Body)
	}
	if strings.Contains(string(r.Body), "deletedBy") {
		t.Errorf("deletedBy leaked in /me/events: %s", r.Body)
	}
	var mine struct {
		Items []flEvent `json:"items"`
	}
	r.decode(t, &mine)
	found := false
	for _, e := range mine.Items {
		if e.ID == ev.ID {
			found = true
			if e.Status != "deleted" || e.DeletedAt != deletedAt {
				t.Errorf("/me/events entry = %+v, want status deleted and deletedAt %s", e, deletedAt)
			}
		}
	}
	if !found {
		t.Errorf("deleted event %s missing from the owner's /me/events", ev.ID)
	}
}
