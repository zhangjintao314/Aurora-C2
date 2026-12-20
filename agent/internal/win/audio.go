//go:build windows

package win

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var procMciSendStringW = modWinmm.NewProc("mciSendStringW")

// audioMu serializes access to the default capture device; MCI aliases are
// also made unique so an overlapping invocation cannot collide with an old one.
var audioMu sync.Mutex

// RecordAudio records from the default capture device with MCI and returns
// the path to a WAV file.
func RecordAudio(seconds int) (string, error) {
	audioMu.Lock()
	defer audioMu.Unlock()
	if seconds <= 0 {
		seconds = 5
	}
	if seconds > 60 {
		seconds = 60
	}
	alias := fmt.Sprintf("aurorarec%d", time.Now().UnixNano())
	path := filepath.Join(os.TempDir(), fmt.Sprintf("aurora-audio-%d.wav", time.Now().UnixNano()))
	mci := func(cmd string) error {
		p, err := windows.UTF16PtrFromString(cmd)
		if err != nil {
			return err
		}
		r, _, e := procMciSendStringW.Call(uintptr(unsafe.Pointer(p)), 0, 0, 0)
		if r != 0 {
			if e == nil || e.Error() == "The operation completed successfully." {
				e = fmt.Errorf("mci error %d", r)
			}
			return fmt.Errorf("mci %q: %w", cmd, e)
		}
		return nil
	}
	if err := mci(fmt.Sprintf(`open new type waveaudio alias %s`, alias)); err != nil {
		return "", err
	}
	opened := true
	defer func() {
		if opened {
			_ = mci(fmt.Sprintf(`close %s`, alias))
		}
	}()
	if err := mci(fmt.Sprintf(`set %s time format ms`, alias)); err != nil {
		return "", err
	}
	if err := mci(fmt.Sprintf(`record %s`, alias)); err != nil {
		return "", err
	}
	time.Sleep(time.Duration(seconds) * time.Second)
	if err := mci(fmt.Sprintf(`stop %s`, alias)); err != nil {
		return "", err
	}
	safePath := strings.ReplaceAll(path, `"`, "")
	if err := mci(fmt.Sprintf(`save %s "%s"`, alias, safePath)); err != nil {
		return "", err
	}
	_ = mci(fmt.Sprintf(`close %s`, alias))
	opened = false
	return path, nil
}
