//go:build windows

package win

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestHiddenCmdCommandQuoting(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "source file.txt")
	dst := filepath.Join(dir, "destination file.txt")
	if err := os.WriteFile(src, []byte("new-content"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dst, []byte("old-content"), 0o644); err != nil {
		t.Fatal(err)
	}
	script := fmt.Sprintf(`copy /y "%s" "%s" && (echo replace-ok & del /f /q "%s")`, src, dst, src)
	out, err := hiddenCmdCommand(script).CombinedOutput()
	if err != nil {
		t.Fatalf("command failed: %v (%s)", err, out)
	}
	body, err := os.ReadFile(dst)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != "new-content" {
		t.Fatalf("destination was not replaced: %q", body)
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatalf("source still exists (err=%v)", err)
	}
}
