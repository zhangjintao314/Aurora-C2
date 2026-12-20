//go:build windows

package win

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

const runKeyPath = `Software\Microsoft\Windows\CurrentVersion\Run`

// StartupFolder returns the current user's Startup folder path.
func StartupFolder() string {
	return filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup")
}

func resolveExe(exe string) (string, error) {
	if exe != "" {
		return exe, nil
	}
	p, err := os.Executable()
	if err != nil {
		return "", err
	}
	return p, nil
}

// InstallPersistence registers the agent using one of: run, startup, schtask
// or watchdog (a minute-level scheduled task that relaunches the agent if it is
// not running). Service persistence is intentionally not offered because this
// agent does not implement the Windows Service Control Manager protocol.
func InstallPersistence(method, name, exe string) error {
	method = strings.ToLower(strings.TrimSpace(method))
	if method == "" {
		method = "run"
	}
	name = SafeName(name)
	exe, err := resolveExe(exe)
	if err != nil {
		return err
	}
	switch method {
	case "run":
		k, _, err := registry.CreateKey(registry.CURRENT_USER, runKeyPath, registry.SET_VALUE)
		if err != nil {
			return err
		}
		defer k.Close()
		return k.SetStringValue(name, `"`+exe+`"`)
	case "startup":
		dst := filepath.Join(StartupFolder(), name+".exe")
		if strings.EqualFold(dst, exe) {
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			return err
		}
		data, err := os.ReadFile(exe)
		if err != nil {
			return err
		}
		return os.WriteFile(dst, data, 0o755)
	case "schtask":
		code, out, err := RunHidden("schtasks", "/Create", "/F", "/SC", "ONLOGON", "/TN", name, "/TR", `"`+exe+`"`)
		if err != nil {
			return err
		}
		if code != 0 {
			return fmt.Errorf("schtasks failed: %s", strings.TrimSpace(out))
		}
		return nil
	case "service":
		return fmt.Errorf("service persistence is not supported by this agent")
	case "watchdog":
		code, out, err := RunHidden("schtasks", "/Create", "/F", "/SC", "MINUTE", "/MO", "1",
			"/TN", name+"_watchdog", "/TR", `"`+exe+`"`)
		if err != nil {
			return err
		}
		if code != 0 {
			return fmt.Errorf("schtasks watchdog failed: %s", strings.TrimSpace(out))
		}
		return nil
	default:
		return fmt.Errorf("unsupported persistence method %q", method)
	}
}

// RemovePersistence deletes the selected persistence mechanism.
func RemovePersistence(method, name string) error {
	method = strings.ToLower(strings.TrimSpace(method))
	if method == "" {
		method = "run"
	}
	name = SafeName(name)
	switch method {
	case "run":
		k, err := registry.OpenKey(registry.CURRENT_USER, runKeyPath, registry.SET_VALUE)
		if err != nil {
			if err == registry.ErrNotExist {
				return nil
			}
			return err
		}
		defer k.Close()
		if err := k.DeleteValue(name); err != nil && err != registry.ErrNotExist {
			return err
		}
		return nil
	case "startup":
		dst := filepath.Join(StartupFolder(), name+".exe")
		if err := os.Remove(dst); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	case "schtask":
		code, out, err := RunHidden("schtasks", "/Delete", "/F", "/TN", name)
		if err != nil {
			return err
		}
		if code != 0 && !strings.Contains(strings.ToLower(out), "cannot find") && !strings.Contains(out, "找不到") {
			return fmt.Errorf("schtasks delete failed: %s", strings.TrimSpace(out))
		}
		return nil
	case "service":
		return fmt.Errorf("service persistence is not supported by this agent")
	case "watchdog":
		code, out, err := RunHidden("schtasks", "/Delete", "/F", "/TN", name+"_watchdog")
		if err != nil {
			return err
		}
		if code != 0 && !strings.Contains(strings.ToLower(out), "cannot find") && !strings.Contains(out, "找不到") {
			return fmt.Errorf("schtasks watchdog delete failed: %s", strings.TrimSpace(out))
		}
		return nil
	default:
		return fmt.Errorf("unsupported persistence method %q", method)
	}
}

// SelfDelete schedules removal of the running executable after exit.
func SelfDelete() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	script := fmt.Sprintf(`ping -n 2 127.0.0.1 >nul & del /f /q "%s"`, exe)
	cmd := hiddenCmdCommand(script)
	_ = cmd.Start()
}

// ScheduleReplace schedules replacement of the running executable with src
// after the current process exits, then starts the new copy. It uses ping (not
// timeout.exe) for the delay because the helper runs with no console and stdin
// redirected to NUL, which timeout.exe rejects.
func ScheduleReplace(src string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	script := fmt.Sprintf(`ping -n 4 127.0.0.1 >nul & copy /y "%s" "%s" && (start "" "%s" & del /f /q "%s")`, src, exe, exe, src)
	cmd := hiddenCmdCommand(script)
	return cmd.Start()
}
