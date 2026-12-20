//go:build windows && 386

package win

// keybdInput and input mirror the Win32 KEYBDINPUT/INPUT layout on 32-bit
// Windows. The union is 4-byte aligned, so there is no padding between Type and
// Ki; KEYBDINPUT is 16 bytes and the union is 24 bytes, completed by 8 trailing
// bytes.
type keybdInput struct {
	Vk        uint16
	Scan      uint16
	Flags     uint32
	Time      uint32
	ExtraInfo uintptr
}

type input struct {
	Type uint32
	Ki   keybdInput
	_    [8]byte
}
