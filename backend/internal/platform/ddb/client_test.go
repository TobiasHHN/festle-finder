package ddb

import (
	"context"
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// Compile-time assertions that both implementations satisfy Store, and the
// real SDK client satisfies API.
var (
	_ Store = (*Client)(nil)
	_ Store = (*Memory)(nil)
	_ API   = (*dynamodb.Client)(nil)
)

type fakeAPI struct {
	getOut *dynamodb.GetItemOutput
	err    error
	put    *dynamodb.PutItemInput
	upd    *dynamodb.UpdateItemInput
	del    *dynamodb.DeleteItemInput
	query  *dynamodb.QueryInput
	qOut   *dynamodb.QueryOutput
}

func (f *fakeAPI) GetItem(_ context.Context, in *dynamodb.GetItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	return f.getOut, f.err
}
func (f *fakeAPI) PutItem(_ context.Context, in *dynamodb.PutItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error) {
	f.put = in
	return &dynamodb.PutItemOutput{}, f.err
}
func (f *fakeAPI) UpdateItem(_ context.Context, in *dynamodb.UpdateItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error) {
	f.upd = in
	return &dynamodb.UpdateItemOutput{Attributes: Item{"x": s("1")}}, f.err
}
func (f *fakeAPI) DeleteItem(_ context.Context, in *dynamodb.DeleteItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error) {
	f.del = in
	return &dynamodb.DeleteItemOutput{}, f.err
}
func (f *fakeAPI) Query(_ context.Context, in *dynamodb.QueryInput, _ ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	f.query = in
	return f.qOut, f.err
}

func TestClientGetNotFound(t *testing.T) {
	c := NewClientWithAPI(&fakeAPI{getOut: &dynamodb.GetItemOutput{}}, "T")
	if _, err := c.GetItem(context.Background(), "a", "b"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
	c = NewClientWithAPI(&fakeAPI{getOut: &dynamodb.GetItemOutput{Item: mk("a", "b")}}, "T")
	if _, err := c.GetItem(context.Background(), "a", "b"); err != nil {
		t.Fatal(err)
	}
}

func TestClientMapsConditionFailed(t *testing.T) {
	f := &fakeAPI{err: &types.ConditionalCheckFailedException{}}
	c := NewClientWithAPI(f, "T")
	err := c.PutItem(context.Background(), mk("a", "b"), PutOptions{Condition: "attribute_not_exists(PK)"})
	if !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("put: %v", err)
	}
	if f.put == nil || *f.put.ConditionExpression != "attribute_not_exists(PK)" || *f.put.TableName != "T" {
		t.Fatalf("bad put input %+v", f.put)
	}
	if _, err := c.UpdateItem(context.Background(), "a", "b", UpdateInput{Expression: "SET x = :x"}); !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("update: %v", err)
	}
	other := errors.New("boom")
	c = NewClientWithAPI(&fakeAPI{err: other}, "T")
	if err := c.PutItem(context.Background(), mk("a", "b"), PutOptions{}); !errors.Is(err, other) {
		t.Fatalf("other error: %v", err)
	}
}

func TestClientQueryBuildsExpression(t *testing.T) {
	f := &fakeAPI{qOut: &dynamodb.QueryOutput{Items: []Item{mk("a", "b")}, LastEvaluatedKey: mk("a", "b")}}
	c := NewClientWithAPI(f, "T")
	out, err := c.Query(context.Background(), QueryInput{
		Index: "GSI2", Limit: 5,
		Key: KeyCondition{PKName: "GSI2PK", PKValue: "X", SKName: "GSI2SK",
			Sort: &SortCondition{Op: SortBetween, Value: "a", Value2: "b"}},
		ScanForward: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	q := f.query
	if *q.KeyConditionExpression != "#kpk = :kpk AND #ksk BETWEEN :ksk AND :ksk2" ||
		*q.IndexName != "GSI2" || *q.Limit != 5 || !*q.ScanIndexForward ||
		q.ExpressionAttributeNames["#ksk"] != "GSI2SK" || len(q.ExpressionAttributeValues) != 3 {
		t.Fatalf("bad query input %+v", q)
	}
	if len(out.Items) != 1 || out.LastKey == nil {
		t.Fatalf("bad output %+v", out)
	}
	if _, err := c.Query(context.Background(), QueryInput{Key: KeyCondition{PKName: "PK", PKValue: "x", Sort: &SortCondition{}}}); err == nil {
		t.Fatal("expected error for missing SKName")
	}
}

func TestClientDeleteConditional(t *testing.T) {
	f := &fakeAPI{}
	c := NewClientWithAPI(f, "T")
	err := c.DeleteItem(context.Background(), "a", "b", DeleteOptions{
		Condition: "#s = :s",
		Names:     map[string]string{"#s": "status"},
		Values:    Item{":s": s("x")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if *f.del.ConditionExpression != "#s = :s" || f.del.ExpressionAttributeNames["#s"] != "status" || len(f.del.ExpressionAttributeValues) != 1 {
		t.Fatalf("condition not passed: %+v", f.del)
	}
	// unconditional: nothing set
	if err := c.DeleteItem(context.Background(), "a", "b", DeleteOptions{}); err != nil {
		t.Fatal(err)
	}
	if f.del.ConditionExpression != nil || f.del.ExpressionAttributeNames != nil || f.del.ExpressionAttributeValues != nil {
		t.Fatalf("expected no condition: %+v", f.del)
	}
	f.err = &types.ConditionalCheckFailedException{}
	if err := c.DeleteItem(context.Background(), "a", "b", DeleteOptions{Condition: "#s = :s"}); !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("want ErrConditionFailed, got %v", err)
	}
}
