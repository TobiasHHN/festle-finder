// Package ddb provides the DynamoDB access layer for the backend: a small
// Store interface (no Scan), an AWS SDK v2 implementation and an in-memory
// fake for tests.
//
// The table uses a single-table design with string key attributes PK and SK.
// Global secondary indexes are GSI1 (GSI1PK/GSI1SK) and GSI2 (GSI2PK/GSI2SK).
package ddb

import (
	"context"
	"errors"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const (
	// AttrPK and AttrSK are the base table key attribute names.
	AttrPK = "PK"
	AttrSK = "SK"
)

var (
	// ErrNotFound is returned by GetItem when no item exists for the key.
	ErrNotFound = errors.New("ddb: item not found")
	// ErrConditionFailed is returned when a condition expression evaluates to false.
	ErrConditionFailed = errors.New("ddb: condition failed")
)

// Item is a DynamoDB item as attribute name to attribute value.
type Item = map[string]types.AttributeValue

// PutOptions are optional settings for PutItem.
type PutOptions struct {
	// Condition is a DynamoDB condition expression, e.g. "attribute_not_exists(PK)".
	// Empty means unconditional.
	Condition string
	// Names maps expression attribute name placeholders (#x) to attribute names.
	Names map[string]string
	// Values maps expression attribute value placeholders (:x) to values.
	Values Item
}

// DeleteOptions are optional settings for DeleteItem.
type DeleteOptions struct {
	// Condition is a DynamoDB condition expression, e.g. "#status = :s".
	// Empty means unconditional.
	Condition string
	// Names maps expression attribute name placeholders (#x) to attribute names.
	Names map[string]string
	// Values maps expression attribute value placeholders (:x) to values.
	Values Item
}

// UpdateInput describes an UpdateItem call.
type UpdateInput struct {
	// Expression is the update expression, e.g. "SET #n = :n, age = :a".
	// The in-memory fake supports only SET (attr = :value) and REMOVE clauses.
	Expression string
	// Condition is an optional condition expression (shares Names/Values).
	Condition string
	Names     map[string]string
	Values    Item
}

// SortOp is the operator of a sort key condition.
type SortOp int

const (
	// SortEq matches SK = Value.
	SortEq SortOp = iota
	// SortBeginsWith matches begins_with(SK, Value).
	SortBeginsWith
	// SortBetween matches Value <= SK <= Value2.
	SortBetween
)

// SortCondition restricts the sort key in a Query.
type SortCondition struct {
	Op     SortOp
	Value  string
	Value2 string // only for SortBetween
}

// KeyCondition is the key condition of a Query. PKName/SKName are the key
// attribute names of the table or index being queried (e.g. "GSI1PK").
type KeyCondition struct {
	PKName  string
	PKValue string
	// SKName is required when Sort is set.
	SKName string
	Sort   *SortCondition
}

// QueryInput describes a Query call.
type QueryInput struct {
	// Index is the index name (e.g. "GSI1"); empty queries the base table.
	Index string
	Key   KeyCondition
	// Limit caps the number of returned items; 0 means no limit.
	Limit int32
	// StartKey is the LastKey of a previous page.
	StartKey Item
	// ScanForward is true for ascending sort key order. Note the zero value
	// is descending; set it explicitly.
	ScanForward bool
}

// QueryOutput is one page of Query results.
type QueryOutput struct {
	Items []Item
	// LastKey is non-nil if more results may exist; pass it as StartKey.
	LastKey Item
}

// Store is the database abstraction used by features. There is deliberately
// no Scan.
type Store interface {
	// GetItem returns the item or ErrNotFound.
	GetItem(ctx context.Context, pk, sk string) (Item, error)
	// PutItem writes item (which must contain PK and SK), replacing any existing
	// item. Returns ErrConditionFailed if opts.Condition is false.
	PutItem(ctx context.Context, item Item, opts PutOptions) error
	// UpdateItem applies an update expression and returns the new item.
	// Returns ErrConditionFailed if in.Condition is false.
	UpdateItem(ctx context.Context, pk, sk string, in UpdateInput) (Item, error)
	// DeleteItem removes the item; deleting a missing item is not an error
	// (unless a condition is set). Returns ErrConditionFailed if opts.Condition
	// is false; the item is then left in place.
	DeleteItem(ctx context.Context, pk, sk string, opts DeleteOptions) error
	// Query returns one page of items matching the key condition.
	Query(ctx context.Context, in QueryInput) (QueryOutput, error)
}
