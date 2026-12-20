// Package agentcfg defines the build configuration embedded in a generated
// agent executable. The configuration is appended to the end of the PE file
// as an AES-256-GCM sealed trailer, so a single prebuilt agent template can be
// personalized per customer without recompilation.
package agentcfg

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
)

const (
	// Magic marks the sealed configuration trailer.
	Magic = "AURORACFG"
	// protocolSecret is mixed into the configuration key. Rotate it together
	// with the agent template whenever agents are rebuilt.
	protocolSecret = "9d3a7c1e5b2f4a6d8c0e1f3a5b7d9c2e4f6a8b0d1c3e5f7a9b1d3f5c7e9a0b2d"
	trailerFixed   = len(Magic) + 4 // magic + uint32 payload length
)

// Config is the per-build agent configuration.
type Config struct {
	// ServerURL is the C2 base URL, for example https://c2.example.com.
	ServerURL string `json:"serverUrl"`
	// LicenseKey is the enrollment key issued by the control plane.
	LicenseKey string `json:"licenseKey"`
	// Name is a display name used for the agent list and mutex naming.
	Name string `json:"name,omitempty"`
	// Tags are free-form labels shown in the panel.
	Tags []string `json:"tags,omitempty"`
	// Persist installs a per-user autostart entry before the first connection.
	Persist bool `json:"persist,omitempty"`
	// StartupDelaySec delays the first connection (used to avoid immediate
	// execution in sandboxed/automated analysis environments).
	StartupDelaySec int `json:"startupDelaySec,omitempty"`
	// HeartbeatSec controls the application-level heartbeat interval.
	HeartbeatSec int `json:"heartbeatSec,omitempty"`
	// Mutex overrides the default single-instance mutex name.
	Mutex string `json:"mutex,omitempty"`
	// InsecureTLS skips certificate verification (development only).
	InsecureTLS bool `json:"insecureTls,omitempty"`
}

func configKey() []byte {
	sum := sha256.Sum256([]byte("aurora-c2/config/v1:" + protocolSecret))
	return sum[:]
}

func newGCM() (cipher.AEAD, error) {
	block, err := aes.NewCipher(configKey())
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// Seal serializes and encrypts the configuration trailer.
// Layout: nonce(12) || ciphertext || tag(16) || "AURORACFG" || uint32(len(nonce+ciphertext+tag)).
func Seal(cfg Config) ([]byte, error) {
	plain, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	aead, err := newGCM()
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	sealed := aead.Seal(nil, nonce, plain, []byte(Magic))
	body := make([]byte, 0, len(nonce)+len(sealed))
	body = append(body, nonce...)
	body = append(body, sealed...)

	out := make([]byte, 0, len(body)+trailerFixed)
	out = append(out, body...)
	out = append(out, []byte(Magic)...)
	var n [4]byte
	binary.BigEndian.PutUint32(n[:], uint32(len(body)))
	out = append(out, n[:]...)
	return out, nil
}

// Extract locates and opens a configuration trailer in b.
// The second result reports whether a trailer was present.
func Extract(b []byte) (*Config, bool, error) {
	if len(b) < trailerFixed {
		return nil, false, nil
	}
	tail := b[len(b)-trailerFixed:]
	if string(tail[:len(Magic)]) != Magic {
		return nil, false, nil
	}
	bodyLen := int(binary.BigEndian.Uint32(tail[len(Magic):]))
	if bodyLen < 12+16 || bodyLen > len(b)-trailerFixed {
		return nil, true, errors.New("agentcfg: corrupt trailer length")
	}
	start := len(b) - trailerFixed - bodyLen
	body := b[start : len(b)-trailerFixed]
	aead, err := newGCM()
	if err != nil {
		return nil, true, err
	}
	nonceSize := aead.NonceSize()
	plain, err := aead.Open(nil, body[:nonceSize], body[nonceSize:], []byte(Magic))
	if err != nil {
		return nil, true, errors.New("agentcfg: configuration authentication failed")
	}
	var cfg Config
	if err := json.Unmarshal(plain, &cfg); err != nil {
		return nil, true, fmt.Errorf("agentcfg: invalid configuration: %w", err)
	}
	return &cfg, true, nil
}

// Append returns template with the sealed configuration trailer appended.
func Append(template []byte, cfg Config) ([]byte, error) {
	trailer, err := Seal(cfg)
	if err != nil {
		return nil, err
	}
	out := make([]byte, 0, len(template)+len(trailer))
	out = append(out, template...)
	out = append(out, trailer...)
	return out, nil
}

// ReadFileConfig extracts the configuration from an executable on disk.
func ReadFileConfig(path string) (*Config, bool, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, false, err
	}
	return Extract(b)
}

// ReadSelf extracts the configuration from the running executable.
func ReadSelf() (*Config, bool, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, false, err
	}
	return ReadFileConfig(exe)
}
