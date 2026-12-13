// Package sqltypes converts between Go's nullable primitives and the *int64
// shape sqlc generates for a nullable SQLite column, and the *int/*string
// shape the API and service layers prefer. Every domain package was
// re-deriving these one-liners independently; this is the one place they
// live now.
package sqltypes

import "strings"

// IntPtr narrows a nullable int64 column to the *int the API returns.
func IntPtr(v *int64) *int {
	if v == nil {
		return nil
	}
	n := int(*v)
	return &n
}

// Int64Ptr widens an API *int to the *int64 a nullable column expects.
func Int64Ptr(v *int) *int64 {
	if v == nil {
		return nil
	}
	n := int64(*v)
	return &n
}

// BoolToInt64 converts a Go bool to the 0/1 a SQLite boolean column stores.
func BoolToInt64(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

// NormalizeOptional trims an optional string and collapses a blank one to
// nil, so that clearing a field stores NULL rather than an empty string.
func NormalizeOptional(v *string) *string {
	if v == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*v)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}
