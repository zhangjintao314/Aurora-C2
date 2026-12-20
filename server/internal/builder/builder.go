// Package builder personalizes a prebuilt agent template with a sealed
// configuration trailer and stores the resulting executable.
package builder

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"aurora-c2/pkg/agentcfg"
	"aurora-c2/pkg/peicon"
)

// Request is the operator-supplied build configuration.
type Request struct {
	Name            string   `json:"name"`
	LicenseID       string   `json:"licenseId"`
	ServerURL       string   `json:"serverUrl"`
	Persist         bool     `json:"persist"`
	StartupDelaySec int      `json:"startupDelaySec"`
	HeartbeatSec    int      `json:"heartbeatSec"`
	InsecureTLS     bool     `json:"insecureTls"`
	Tags            []string `json:"tags,omitempty"`
	// IconBase64 is an optional ICO image (base64 or data URL, max 1 MiB)
	// embedded as the executable icon.
	IconBase64 string `json:"iconBase64,omitempty"`
}

// Result describes a produced executable.
type Result struct {
	Path   string
	Size   int64
	SHA256 string
}

type Builder struct {
	templatePath string
	dataDir      string
}

func New(templatePath, dataDir string) *Builder {
	return &Builder{templatePath: templatePath, dataDir: dataDir}
}

// TemplatePath returns the configured agent template path.
func (b *Builder) TemplatePath() string { return b.templatePath }

// Available reports whether an agent template exists on disk.
func (b *Builder) Available() bool {
	st, err := os.Stat(b.templatePath)
	return err == nil && !st.IsDir() && st.Size() > 0
}

// Build appends a sealed configuration containing the given license key to
// the agent template and writes the output under dataDir/builds/<id>.exe.
func (b *Builder) Build(id string, req Request, licenseKey string) (*Result, error) {
	if strings.TrimSpace(req.ServerURL) == "" {
		return nil, errors.New("server URL is required")
	}
	if strings.TrimSpace(req.Name) == "" {
		req.Name = "agent"
	}
	tmpl, err := os.ReadFile(b.templatePath)
	if err != nil {
		return nil, fmt.Errorf("read agent template: %w", err)
	}
	if len(tmpl) < 1024 {
		return nil, errors.New("agent template is empty or invalid")
	}
	if strings.TrimSpace(req.IconBase64) != "" {
		patched, err := withIcon(tmpl, req.IconBase64)
		if err != nil {
			return nil, err
		}
		tmpl = patched
	}
	cfg := agentcfg.Config{
		ServerURL:       strings.TrimRight(req.ServerURL, "/"),
		LicenseKey:      licenseKey,
		Name:            req.Name,
		Tags:            req.Tags,
		Persist:         req.Persist,
		StartupDelaySec: req.StartupDelaySec,
		HeartbeatSec:    req.HeartbeatSec,
		InsecureTLS:     req.InsecureTLS,
	}
	out, err := agentcfg.Append(tmpl, cfg)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(b.dataDir, "builds")
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, id+".exe")
	if err := os.WriteFile(path, out, 0o750); err != nil {
		return nil, err
	}
	sum := sha256.Sum256(out)
	return &Result{Path: path, Size: int64(len(out)), SHA256: hex.EncodeToString(sum[:])}, nil
}

// withIcon decodes an ICO file (base64 or data URL) and embeds it as the
// executable icon.
func withIcon(tmpl []byte, encoded string) ([]byte, error) {
	raw := strings.TrimSpace(encoded)
	if strings.HasPrefix(raw, "data:") {
		if i := strings.IndexByte(raw, ','); i >= 0 {
			raw = raw[i+1:]
		}
	}
	icoBytes, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("icon is not valid base64: %w", err)
	}
	return peicon.ApplyICO(tmpl, icoBytes)
}
