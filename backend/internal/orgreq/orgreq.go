// Package orgreq holds the organizer-request domain types and validation
// (feature 008).
package orgreq

// TimeLayout is the normalized UTC timestamp format.
const TimeLayout = "2006-01-02T15:04:05Z"

const (
	StatusPending  = "pending"
	StatusApproved = "approved"
	StatusRejected = "rejected"
)

// ValidStatus reports whether s is a known request status.
func ValidStatus(s string) bool {
	switch s {
	case StatusPending, StatusApproved, StatusRejected:
		return true
	}
	return false
}

// Request is the stored and returned organizer request. DecidedBy/DecidedAt are
// null in JSON until decided and omitted from DynamoDB when nil.
type Request struct {
	UserID      string  `json:"userId" dynamodbav:"userId"`
	DisplayName string  `json:"displayName" dynamodbav:"displayName"`
	Contact     string  `json:"contact" dynamodbav:"contact"`
	Note        string  `json:"note" dynamodbav:"note"`
	Status      string  `json:"status" dynamodbav:"status"`
	CreatedAt   string  `json:"createdAt" dynamodbav:"createdAt"`
	UpdatedAt   string  `json:"updatedAt" dynamodbav:"updatedAt"`
	DecidedBy   *string `json:"decidedBy" dynamodbav:"decidedBy,omitempty"`
	DecidedAt   *string `json:"decidedAt" dynamodbav:"decidedAt,omitempty"`
}

// Input is the client-supplied part of a request. Everything else (userId,
// status, decidedBy, ...) is dropped on decode.
type Input struct {
	DisplayName string `json:"displayName"`
	Contact     string `json:"contact"`
	Note        string `json:"note"`
}
