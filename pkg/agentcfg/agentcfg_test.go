package agentcfg

import (
	"bytes"
	"testing"
)

func TestSealExtractRoundTrip(t *testing.T) {
	cfg := Config{
		ServerURL:       "https://c2.example.test",
		LicenseKey:      "AUR-AAAA-BBBB-CCCC-DDDD-EEEE",
		Name:            "test-agent",
		Tags:            []string{"a", "b"},
		Persist:         true,
		StartupDelaySec: 7,
		HeartbeatSec:    20,
		InsecureTLS:     true,
	}
	trailer, err := Seal(cfg)
	if err != nil {
		t.Fatalf("seal: %v", err)
	}
	template := append([]byte("MZ-fake-template"), []byte("0123456789")...)
	exe := append(append([]byte(nil), template...), trailer...)
	got, found, err := Extract(exe)
	if err != nil || !found {
		t.Fatalf("extract: found=%v err=%v", found, err)
	}
	if got.ServerURL != cfg.ServerURL || got.LicenseKey != cfg.LicenseKey || got.Name != cfg.Name ||
		!got.Persist || got.StartupDelaySec != cfg.StartupDelaySec || got.HeartbeatSec != cfg.HeartbeatSec ||
		!got.InsecureTLS || len(got.Tags) != 2 {
		t.Fatalf("unexpected config: %+v", got)
	}
}

func TestExtractNoTrailer(t *testing.T) {
	_, found, err := Extract([]byte("not an agent executable"))
	if err != nil || found {
		t.Fatalf("found=%v err=%v", found, err)
	}
}

func TestExtractRejectsTamperedTrailer(t *testing.T) {
	cfg := Config{ServerURL: "https://c2.example.test", LicenseKey: "key"}
	trailer, err := Seal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	exe := append([]byte("MZ-template"), trailer...)
	tampered := append([]byte(nil), exe...)
	tampered[len(tampered)-trailerFixed-1] ^= 0xff
	_, found, err := Extract(tampered)
	if !found || err == nil {
		t.Fatalf("expected authentication failure, found=%v err=%v", found, err)
	}
}

func TestSealProducesDifferentCiphertexts(t *testing.T) {
	cfg := Config{ServerURL: "https://x", LicenseKey: "k"}
	a, _ := Seal(cfg)
	b, _ := Seal(cfg)
	if bytes.Equal(a, b) {
		t.Fatal("expected randomized nonces to produce different ciphertexts")
	}
}
