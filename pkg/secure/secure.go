// Package secure implements the application-layer transport cipher used
// between Aurora agents and the C2 server. The session key is derived from
// the enrollment (license) key so no key material is ever sent on the wire.
package secure

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
)

const (
	nonceSize = 12
	version   = "aurora-c2/session/v1:"
)

// Cipher seals and opens application frames with AES-256-GCM.
type Cipher struct {
	aead cipher.AEAD
}

// DeriveKey derives the 32-byte session key from an enrollment key.
func DeriveKey(licenseKey string) []byte {
	sum := sha256.Sum256([]byte(version + licenseKey))
	return sum[:]
}

// NewFromLicense builds a cipher bound to the enrollment key.
func NewFromLicense(licenseKey string) (*Cipher, error) {
	return New(DeriveKey(licenseKey))
}

// New builds a cipher from a raw 32-byte key.
func New(key []byte) (*Cipher, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("secure: key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Cipher{aead: aead}, nil
}

// Seal encrypts plain with a fresh nonce. Output is nonce || ciphertext || tag.
func (c *Cipher) Seal(plain []byte) []byte {
	nonce := make([]byte, nonceSize)
	if _, err := rand.Read(nonce); err != nil {
		panic("secure: crypto/rand unavailable: " + err.Error())
	}
	out := make([]byte, 0, nonceSize+len(plain)+c.aead.Overhead())
	out = append(out, nonce...)
	return c.aead.Seal(out, nonce, plain, nil)
}

// Open decrypts a frame produced by Seal.
func (c *Cipher) Open(frame []byte) ([]byte, error) {
	if len(frame) < nonceSize+c.aead.Overhead() {
		return nil, errors.New("secure: frame too short")
	}
	nonce := frame[:nonceSize]
	plain, err := c.aead.Open(nil, nonce, frame[nonceSize:], nil)
	if err != nil {
		return nil, errors.New("secure: authentication failed")
	}
	return plain, nil
}
