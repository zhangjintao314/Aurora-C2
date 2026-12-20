//go:build windows

package win

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func parseDshowVideoDevices(out string) []string {
	var devices []string
	seen := map[string]bool{}
	for _, line := range strings.Split(out, "\n") {
		if !strings.Contains(line, "(video)") {
			continue
		}
		start := strings.Index(line, `"`)
		if start < 0 {
			continue
		}
		rest := line[start+1:]
		end := strings.Index(rest, `"`)
		if end <= 0 {
			continue
		}
		name := rest[:end]
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		devices = append(devices, name)
	}
	return devices
}

// CaptureWebcam grabs a single frame from a DirectShow capture device using
// ffmpeg when ffmpeg is available on the target.
func CaptureWebcam(device, quality int) (string, error) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		return "", errors.New("ffmpeg is not available on the target")
	}
	_, listOut, _ := RunHidden(ffmpeg, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy")
	devices := parseDshowVideoDevices(listOut)
	if len(devices) == 0 {
		return "", errors.New("no DirectShow video capture device found")
	}
	if device < 0 || device >= len(devices) {
		return "", fmt.Errorf("video device index %d out of range (%d found)", device, len(devices))
	}
	if quality < 2 || quality > 31 {
		quality = 4
	}
	path := filepath.Join(os.TempDir(), fmt.Sprintf("aurora-webcam-%d.jpg", time.Now().UnixNano()))
	args := []string{
		"-hide_banner", "-loglevel", "error",
		"-f", "dshow", "-i", `video="` + devices[device] + `"`,
		"-frames:v", "1", "-q:v", strconv.Itoa(quality), "-y", path,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	HideWindow(cmd)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("webcam capture failed: %v: %s", err, strings.TrimSpace(string(out)))
	}
	return path, nil
}
