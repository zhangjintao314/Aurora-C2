//go:build windows

// Package win contains the Windows-specific capabilities of the Aurora agent.
package win

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unicode"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modUser32   = windows.NewLazySystemDLL("user32.dll")
	modGdi32    = windows.NewLazySystemDLL("gdi32.dll")
	modKernel32 = windows.NewLazySystemDLL("kernel32.dll")
	modWinmm    = windows.NewLazySystemDLL("winmm.dll")
	modCrypt32  = windows.NewLazySystemDLL("crypt32.dll")

	procMultiByteToWideChar = modKernel32.NewProc("MultiByteToWideChar")
)

// OEMToString decodes bytes captured from cmd.exe or Windows PowerShell.
// Console programs write their stdout/stderr in the system OEM code page when
// redirected, not UTF-8; without this conversion, non-ASCII output would be
// stored as invalid UTF-8 and appear as replacement characters in the panel.
func OEMToString(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	const cpOEM = 1
	n, _, _ := procMultiByteToWideChar.Call(cpOEM, 0,
		uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)), 0, 0)
	if n == 0 {
		return string(data)
	}
	buf := make([]uint16, n)
	r, _, _ := procMultiByteToWideChar.Call(cpOEM, 0,
		uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)),
		uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if r == 0 {
		return string(data)
	}
	return syscall.UTF16ToString(buf[:r])
}

// HideWindow starts the command without a console window.
func HideWindow(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= 0x08000000 // CREATE_NO_WINDOW
}

// RunHidden executes a command with no visible window and returns its exit
// code and combined output. A non-zero exit code is not an error; only start
// failures are.
func RunHidden(name string, args ...string) (int, string, error) {
	cmd := exec.Command(name, args...)
	HideWindow(cmd)
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	err := cmd.Run()
	if err == nil {
		return 0, buf.String(), nil
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.ExitCode(), buf.String(), nil
	}
	return 1, buf.String(), err
}

// EnableDPIAwareness makes GDI coordinates match physical pixels.
func EnableDPIAwareness() {
	proc := modUser32.NewProc("SetProcessDPIAware")
	_, _, _ = proc.Call()
}

// Username returns the current user name.
func Username() string {
	if v := os.Getenv("USERNAME"); v != "" {
		return v
	}
	return "unknown"
}

// Hostname returns the machine name.
func Hostname() string {
	h, err := os.Hostname()
	if err != nil {
		return "unknown"
	}
	return h
}

// SingleInstance creates a named mutex. The returned handle must stay open
// for the lifetime of the process. already is true if another instance owns
// the mutex.
func SingleInstance(name string) (windows.Handle, bool, error) {
	p, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return 0, false, err
	}
	h, err := windows.CreateMutex(nil, false, p)
	if h == 0 {
		return 0, false, err
	}
	// x/sys returns a valid handle together with ERROR_ALREADY_EXISTS when the
	// mutex already exists; check that error directly instead of re-querying
	// the thread's last-error value later.
	return h, errors.Is(err, windows.ERROR_ALREADY_EXISTS), nil
}

// SafeName reduces a string to characters that are safe in registry value
// names and scheduled-task names.
func SafeName(name string) string {
	var b strings.Builder
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		}
	}
	out := strings.Trim(b.String(), ".")
	if out == "" {
		out = "AuroraAgent"
	}
	if len(out) > 80 {
		out = out[:80]
	}
	return out
}

func errString(proc string, err error) error {
	if err == nil {
		return fmt.Errorf("%s failed", proc)
	}
	return fmt.Errorf("%s failed: %w", proc, err)
}

func hiddenCommand(name string, args ...string) *exec.Cmd {
	cmd := exec.Command(name, args...)
	HideWindow(cmd)
	return cmd
}

// hiddenCmdCommand runs a command string through cmd.exe using a raw command
// line. os/exec's normal argument escaping is not compatible with cmd.exe's
// own quoting rules once the command contains quoted paths and the &/&&
// operators; cmd.exe's /s switch lets us supply one manually wrapped command.
func hiddenCmdCommand(command string) *exec.Cmd {
	exe := os.Getenv("ComSpec")
	if exe == "" {
		if root := os.Getenv("SystemRoot"); root != "" {
			exe = filepath.Join(root, "System32", "cmd.exe")
		} else {
			exe = "cmd.exe"
		}
	}
	cmd := exec.Command(exe)
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
		CmdLine:       `"` + exe + `" /d /s /c "` + command + `"`,
	}
	return cmd
}
