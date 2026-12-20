package secure

import (
	"bytes"
	"testing"
)

func TestSealOpen(t *testing.T) {
	c, err := NewFromLicense("AUR-AAAA-BBBB-CCCC-DDDD-EEEE")
	if err != nil {
		t.Fatal(err)
	}
	plain := []byte("hello agent")
	frame := c.Seal(plain)
	got, err := c.Open(frame)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, plain) {
		t.Fatalf("got %q", got)
	}
	again := c.Seal(plain)
	if bytes.Equal(frame, again) {
		t.Fatal("expected a fresh nonce")
	}
}

func TestOpenWrongKey(t *testing.T) {
	a, _ := NewFromLicense("license-one")
	b, _ := NewFromLicense("license-two")
	frame := a.Seal([]byte("secret"))
	if _, err := b.Open(frame); err == nil {
		t.Fatal("expected authentication failure")
	}
}

func TestOpenTampered(t *testing.T) {
	c, _ := NewFromLicense("license")
	frame := c.Seal([]byte("secret"))
	frame[len(frame)-1] ^= 1
	if _, err := c.Open(frame); err == nil {
		t.Fatal("expected authentication failure")
	}
	if _, err := c.Open([]byte("short")); err == nil {
		t.Fatal("expected short frame error")
	}
}
