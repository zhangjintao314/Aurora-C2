//go:build windows

package win

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// Process is a minimal process enumeration entry.
type Process struct {
	PID  int
	Name string
}

// ListProcesses enumerates running processes using the Toolhelp snapshot API.
// This does not depend on tasklist being on PATH or permitted by policy.
func ListProcesses() ([]Process, error) {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(snapshot)

	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	if err := windows.Process32First(snapshot, &entry); err != nil {
		return nil, err
	}
	var out []Process
	for {
		out = append(out, Process{PID: int(entry.ProcessID), Name: windows.UTF16ToString(entry.ExeFile[:])})
		if err := windows.Process32Next(snapshot, &entry); err != nil {
			break
		}
	}
	return out, nil
}
