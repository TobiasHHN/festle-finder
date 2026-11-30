package ddb

import (
	"context"
	"errors"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// API is the subset of the SDK DynamoDB client used by Client; it exists so
// tests can substitute a fake.
type API interface {
	GetItem(ctx context.Context, in *dynamodb.GetItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error)
	PutItem(ctx context.Context, in *dynamodb.PutItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error)
	UpdateItem(ctx context.Context, in *dynamodb.UpdateItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error)
	DeleteItem(ctx context.Context, in *dynamodb.DeleteItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error)
	Query(ctx context.Context, in *dynamodb.QueryInput, opts ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error)
}

// Client is the AWS SDK v2 implementation of Store.
type Client struct {
	api   API
	table string
}

var _ Store = (*Client)(nil)

// NewClient creates a Store backed by DynamoDB. endpoint is optional (empty
// uses the real AWS endpoint; set it for DynamoDB Local). region may be empty
// to use the default resolution chain.
func NewClient(ctx context.Context, tableName, endpoint, region string) (Store, error) {
	if tableName == "" {
		return nil, errors.New("ddb: table name is required")
	}
	var loadOpts []func(*awsconfig.LoadOptions) error
	if region != "" {
		loadOpts = append(loadOpts, awsconfig.WithRegion(region))
	}
	cfg, err := awsconfig.LoadDefaultConfig(ctx, loadOpts...)
	if err != nil {
		return nil, fmt.Errorf("ddb: load aws config: %w", err)
	}
	api := dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) {
		if endpoint != "" {
			o.BaseEndpoint = aws.String(endpoint)
		}
	})
	return NewClientWithAPI(api, tableName), nil
}

// NewClientWithAPI wraps an existing API implementation (used by tests).
func NewClientWithAPI(api API, tableName string) *Client {
	return &Client{api: api, table: tableName}
}

func key(pk, sk string) Item {
	return Item{
		AttrPK: &types.AttributeValueMemberS{Value: pk},
		AttrSK: &types.AttributeValueMemberS{Value: sk},
	}
}

func mapErr(err error) error {
	var ccf *types.ConditionalCheckFailedException
	if errors.As(err, &ccf) {
		return ErrConditionFailed
	}
	return err
}

func nilIfEmptyNames(m map[string]string) map[string]string {
	if len(m) == 0 {
		return nil
	}
	return m
}

func nilIfEmptyValues(m Item) Item {
	if len(m) == 0 {
		return nil
	}
	return m
}

func nilIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return aws.String(s)
}

// GetItem implements Store.
func (c *Client) GetItem(ctx context.Context, pk, sk string) (Item, error) {
	out, err := c.api.GetItem(ctx, &dynamodb.GetItemInput{
		TableName:      aws.String(c.table),
		Key:            key(pk, sk),
		ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return nil, err
	}
	if len(out.Item) == 0 {
		return nil, ErrNotFound
	}
	return out.Item, nil
}

// PutItem implements Store.
func (c *Client) PutItem(ctx context.Context, item Item, opts PutOptions) error {
	_, err := c.api.PutItem(ctx, &dynamodb.PutItemInput{
		TableName:                 aws.String(c.table),
		Item:                      item,
		ConditionExpression:       nilIfEmpty(opts.Condition),
		ExpressionAttributeNames:  nilIfEmptyNames(opts.Names),
		ExpressionAttributeValues: nilIfEmptyValues(opts.Values),
	})
	return mapErr(err)
}

// UpdateItem implements Store.
func (c *Client) UpdateItem(ctx context.Context, pk, sk string, in UpdateInput) (Item, error) {
	out, err := c.api.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:                 aws.String(c.table),
		Key:                       key(pk, sk),
		UpdateExpression:          aws.String(in.Expression),
		ConditionExpression:       nilIfEmpty(in.Condition),
		ExpressionAttributeNames:  nilIfEmptyNames(in.Names),
		ExpressionAttributeValues: nilIfEmptyValues(in.Values),
		ReturnValues:              types.ReturnValueAllNew,
	})
	if err != nil {
		return nil, mapErr(err)
	}
	return out.Attributes, nil
}

// DeleteItem implements Store.
func (c *Client) DeleteItem(ctx context.Context, pk, sk string, opts DeleteOptions) error {
	_, err := c.api.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName:                 aws.String(c.table),
		Key:                       key(pk, sk),
		ConditionExpression:       nilIfEmpty(opts.Condition),
		ExpressionAttributeNames:  nilIfEmptyNames(opts.Names),
		ExpressionAttributeValues: nilIfEmptyValues(opts.Values),
	})
	return mapErr(err)
}

// Query implements Store.
func (c *Client) Query(ctx context.Context, in QueryInput) (QueryOutput, error) {
	names := map[string]string{"#kpk": in.Key.PKName}
	values := Item{":kpk": &types.AttributeValueMemberS{Value: in.Key.PKValue}}
	expr := "#kpk = :kpk"
	if s := in.Key.Sort; s != nil {
		if in.Key.SKName == "" {
			return QueryOutput{}, errors.New("ddb: SKName required with sort condition")
		}
		names["#ksk"] = in.Key.SKName
		values[":ksk"] = &types.AttributeValueMemberS{Value: s.Value}
		switch s.Op {
		case SortEq:
			expr += " AND #ksk = :ksk"
		case SortBeginsWith:
			expr += " AND begins_with(#ksk, :ksk)"
		case SortBetween:
			values[":ksk2"] = &types.AttributeValueMemberS{Value: s.Value2}
			expr += " AND #ksk BETWEEN :ksk AND :ksk2"
		default:
			return QueryOutput{}, fmt.Errorf("ddb: unknown sort op %d", s.Op)
		}
	}
	qi := &dynamodb.QueryInput{
		TableName:                 aws.String(c.table),
		IndexName:                 nilIfEmpty(in.Index),
		KeyConditionExpression:    aws.String(expr),
		ExpressionAttributeNames:  names,
		ExpressionAttributeValues: values,
		ScanIndexForward:          aws.Bool(in.ScanForward),
		ExclusiveStartKey:         nilIfEmptyValues(in.StartKey),
	}
	if in.Limit > 0 {
		qi.Limit = aws.Int32(in.Limit)
	}
	out, err := c.api.Query(ctx, qi)
	if err != nil {
		return QueryOutput{}, err
	}
	return QueryOutput{Items: out.Items, LastKey: nilIfEmptyValues(out.LastEvaluatedKey)}, nil
}
