//go:build windows

package win

import (
	"runtime"
	"time"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	procOpenClipboard          = modUser32.NewProc("OpenClipboard")
	procCloseClipboard         = modUser32.NewProc("CloseClipboard")
	procEmptyClipboard         = modUser32.NewProc("EmptyClipboard")
	procGetClipboardData       = modUser32.NewProc("GetClipboardData")
	procSetClipboardData       = modUser32.NewProc("SetClipboardData")
	procGlobalAlloc            = modKernel32.NewProc("GlobalAlloc")
	procGlobalFree             = modKernel32.NewProc("GlobalFree")
	procGlobalLock             = modKernel32.NewProc("GlobalLock")
	procGlobalUnlock           = modKernel32.NewProc("GlobalUnlock")
)

const cfUnicodeText = 13
const gmemMoveable = 0x0002

func openClipboard() error {
	var last error
	for i := 0; i < 10; i++ {
		r1, _, err := procOpenClipboard.Call(0)
		if r1 != 0 {
			return nil
		}
		last = err
		time.Sleep(30 * time.Millisecond)
	}
	return errString("OpenClipboard", last)
}

// GetClipboardText returns the clipboard's Unicode text.
func GetClipboardText() (string, error) {
	if err := openClipboard(); err != nil {
		return "", err
	}
	defer procCloseClipboard.Call()
	h, _, _ := procGetClipboardData.Call(cfUnicodeText)
	if h == 0 {
		return "", nil
	}
	ptr, _, err := procGlobalLock.Call(h)
	if ptr == 0 {
		return "", errString("GlobalLock", err)
	}
	defer procGlobalUnlock.Call(h)
	text := windows.UTF16PtrToString((*uint16)(unsafe.Pointer(ptr)))
	runtime.KeepAlive(h)
	return text, nil
}

// SetClipboardText replaces the clipboard with the given Unicode text.
func SetClipboardText(text string) error {
	if err := openClipboard(); err != nil {
		return err
	}
	defer procCloseClipboard.Call()
	procEmptyClipboard.Call()

	units := utf16.Encode([]rune(text))
	n := len(units) + 1
	h, _, err := procGlobalAlloc.Call(gmemMoveable, uintptr(n*2))
	if h == 0 {
		return errString("GlobalAlloc", err)
	}
	ptr, _, err := procGlobalLock.Call(h)
	if ptr == 0 {
		procGlobalFree.Call(h)
		return errString("GlobalLock", err)
	}
	dst := unsafe.Slice((*uint16)(unsafe.Pointer(ptr)), n)
	copy(dst, units)
	dst[len(units)] = 0
	procGlobalUnlock.Call(h)
	runtime.KeepAlive(units)
	r1, _, err := procSetClipboardData.Call(cfUnicodeText, h)
	if r1 == 0 {
		procGlobalFree.Call(h)
		return errString("SetClipboardData", err)
	}
	return nil
}

