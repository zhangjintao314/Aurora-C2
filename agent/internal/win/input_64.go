//go:build windows && (amd64 || arm64)

package win

// keybdInput and input mirror the Win32 KEYBDINPUT/INPUT layout on 64-bit
// Windows. INPUT's union is 8-byte aligned and occupies 32 bytes; the current
// keyboard variant is 24 bytes, so 8 trailing bytes complete the union.
type keybdInput struct {
	Vk        uint16
	Scan      uint16
	Flags     uint32
	Time      uint32
	ExtraInfo uintptr
}

type input struct {
	Type uint32
	_    uint32
	Ki   keybdInput
	_    [8]byte
}
