//go:build emulator

package emulatortest

import (
	"context"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

var ddbc *dynamodb.Client

func initDynamo() { ddbc = dynamodb.NewFromConfig(awsCfg) }

// AC-7: the table comes from infra/modules/data, so a schema change there fails this test.
func TestTableSchema(t *testing.T) {
	out, err := ddbc.DescribeTable(context.Background(), &dynamodb.DescribeTableInput{TableName: aws.String(res.Table)})
	if err != nil {
		t.Fatalf("DescribeTable %s: %v", res.Table, err)
	}
	tbl := out.Table

	keys := func(ks []ddbtypes.KeySchemaElement) map[ddbtypes.KeyType]string {
		m := map[ddbtypes.KeyType]string{}
		for _, k := range ks {
			m[k.KeyType] = aws.ToString(k.AttributeName)
		}
		return m
	}
	if k := keys(tbl.KeySchema); len(tbl.KeySchema) != 2 || k[ddbtypes.KeyTypeHash] != "PK" || k[ddbtypes.KeyTypeRange] != "SK" {
		t.Errorf("key schema = %+v, want HASH PK and RANGE SK", tbl.KeySchema)
	}

	// billing: on demand. The summary may be absent; then no provisioned capacity may be set.
	switch {
	case tbl.BillingModeSummary != nil:
		if tbl.BillingModeSummary.BillingMode != ddbtypes.BillingModePayPerRequest {
			t.Errorf("billing mode = %s, want PAY_PER_REQUEST", tbl.BillingModeSummary.BillingMode)
		}
	case tbl.ProvisionedThroughput != nil && (aws.ToInt64(tbl.ProvisionedThroughput.ReadCapacityUnits) != 0 || aws.ToInt64(tbl.ProvisionedThroughput.WriteCapacityUnits) != 0):
		t.Errorf("provisioned throughput set: %+v", tbl.ProvisionedThroughput)
	}

	wantAttrs := map[string]bool{"PK": true, "SK": true, "GSI1PK": true, "GSI1SK": true, "GSI2PK": true, "GSI2SK": true}
	if len(tbl.AttributeDefinitions) != len(wantAttrs) {
		t.Errorf("attribute definitions = %d, want %d", len(tbl.AttributeDefinitions), len(wantAttrs))
	}
	for _, a := range tbl.AttributeDefinitions {
		if !wantAttrs[aws.ToString(a.AttributeName)] {
			t.Errorf("unexpected attribute %s", aws.ToString(a.AttributeName))
		}
		if a.AttributeType != ddbtypes.ScalarAttributeTypeS {
			t.Errorf("attribute %s has type %s, want S", aws.ToString(a.AttributeName), a.AttributeType)
		}
	}

	if len(tbl.GlobalSecondaryIndexes) != 2 {
		t.Fatalf("GSIs = %d, want exactly GSI1 and GSI2", len(tbl.GlobalSecondaryIndexes))
	}
	for _, g := range tbl.GlobalSecondaryIndexes {
		name := aws.ToString(g.IndexName)
		if name != "GSI1" && name != "GSI2" {
			t.Errorf("unexpected index %s", name)
			continue
		}
		k := keys(g.KeySchema)
		if len(g.KeySchema) != 2 || k[ddbtypes.KeyTypeHash] != name+"PK" || k[ddbtypes.KeyTypeRange] != name+"SK" {
			t.Errorf("%s key schema = %+v, want HASH %sPK and RANGE %sSK", name, g.KeySchema, name, name)
		}
		if g.Projection == nil || g.Projection.ProjectionType != ddbtypes.ProjectionTypeAll {
			t.Errorf("%s projection = %+v, want ALL", name, g.Projection)
		}
	}
}

func TestImageBucketExists(t *testing.T) {
	if _, err := s3c.HeadBucket(context.Background(), &s3.HeadBucketInput{Bucket: aws.String(res.Bucket)}); err != nil {
		t.Fatalf("HeadBucket %s: %v", res.Bucket, err)
	}
}

func TestPoolsAndCreatorGroup(t *testing.T) {
	ctx := context.Background()
	if res.UserPoolID == res.AdminPoolID {
		t.Fatalf("user pool and admin pool must differ, both are %s", res.UserPoolID)
	}
	for name, id := range map[string]string{"user pool": res.UserPoolID, "admin pool": res.AdminPoolID} {
		out, err := cogc.DescribeUserPool(ctx, &cognitoidentityprovider.DescribeUserPoolInput{UserPoolId: aws.String(id)})
		if err != nil {
			t.Errorf("DescribeUserPool (%s, %s): %v", name, id, err)
			continue
		}
		if aws.ToString(out.UserPool.Id) != id {
			t.Errorf("%s: id %s, want %s", name, aws.ToString(out.UserPool.Id), id)
		}
	}
	g, err := cogc.GetGroup(ctx, &cognitoidentityprovider.GetGroupInput{UserPoolId: aws.String(res.UserPoolID), GroupName: aws.String("creator")})
	if err != nil {
		t.Fatalf("GetGroup creator in user pool: %v", err)
	}
	if aws.ToString(g.Group.GroupName) != "creator" {
		t.Errorf("group = %s, want creator", aws.ToString(g.Group.GroupName))
	}
}

// Smoke test of the shared helpers: real users, identities, HTTP call and error assertion.
func TestHelpersSmoke(t *testing.T) {
	viewer := newUser(t, res.UserPoolID)
	admin := newUser(t, res.AdminPoolID)
	if viewer == "" || viewer == admin {
		t.Fatalf("expected two distinct subs, got %q and %q", viewer, admin)
	}
	if r := call(t, "GET", "/health", anonymous(), nil); r.Status != 200 {
		t.Fatalf("GET /health = %d", r.Status)
	}
	r := call(t, "GET", "/me", asCreator(viewer), nil)
	var me struct {
		Sub    string
		Groups []string
	}
	r.decode(t, &me)
	if r.Status != 200 || me.Sub != viewer || len(me.Groups) != 1 || me.Groups[0] != "creator" {
		t.Fatalf("GET /me as creator = %d %+v", r.Status, me)
	}
	assertError(t, call(t, "GET", "/me", anonymous(), nil), 401, "UNAUTHORIZED")
	assertError(t, call(t, "GET", "/me", asAdmin(admin), nil), 403, "FORBIDDEN")
	if p := validEvent(uniqueID("x")); p["startsAt"] == "" {
		t.Fatal("validEvent without startsAt")
	}
}
