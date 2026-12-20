// Package ids provides collision-resistant identifiers for the Aurora C2
// control plane and agent.
package ids

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
)

// New returns a random RFC 4122 version 4 UUID.
func New() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("ids: crypto/rand unavailable: " + err.Error())
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// Token returns a random lower-case hexadecimal token of n bytes (2n chars).
func Token(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("ids: crypto/rand unavailable: " + err.Error())
	}
	return hex.EncodeToString(b)
}

// Short returns a short random hexadecimal identifier.
func Short(n int) string {
	return Token(n)
}
