//go:build windows

package win

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"testing"
)

func TestDecryptChromiumV10(t *testing.T) {
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	nonce := make([]byte, 12)
	for i := range nonce {
		nonce[i] = byte(100 + i)
	}
	blob := append([]byte("v10"), nonce...)
	blob = append(blob, gcm.Seal(nil, nonce, []byte("s3cret-pass"), nil)...)
	got, err := decryptChromium(blob, key)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	if got != "s3cret-pass" {
		t.Fatalf("got %q", got)
	}
}

func TestDecryptChromiumV20IsReported(t *testing.T) {
	if _, err := decryptChromium([]byte("v20-not-really"), make([]byte, 32)); err == nil {
		t.Fatal("expected v20 to be reported as unsupported")
	}
}

func TestStripCookieHostHash(t *testing.T) {
	host := ".example.com"
	sum := sha256.Sum256([]byte(host))
	plain := append(sum[:], []byte("cookie-value")...)
	got := stripCookieHostHash(host, plain, 24)
	if !bytes.Equal(got, []byte("cookie-value")) {
		t.Fatalf("got %q", got)
	}
	if got := stripCookieHostHash(host, []byte("legacy-value"), 23); !bytes.Equal(got, []byte("legacy-value")) {
		t.Fatalf("older database should not be stripped: %q", got)
	}
	if got := stripCookieHostHash(".other.example", plain, 24); !bytes.Equal(got, plain) {
		t.Fatalf("mismatched host hash should not be stripped: %q", got)
	}
}
