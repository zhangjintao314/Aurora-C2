//go:build windows

package win

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"time"
	"unicode/utf16"
	"unsafe"
)

var (
	procGetSystemMetrics       = modUser32.NewProc("GetSystemMetrics")
	procGetDC                  = modUser32.NewProc("GetDC")
	procReleaseDC              = modUser32.NewProc("ReleaseDC")
	procCreateCompatibleDC     = modGdi32.NewProc("CreateCompatibleDC")
	procDeleteDC               = modGdi32.NewProc("DeleteDC")
	procCreateCompatibleBitmap = modGdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject           = modGdi32.NewProc("SelectObject")
	procDeleteObject           = modGdi32.NewProc("DeleteObject")
	procBitBlt                 = modGdi32.NewProc("BitBlt")
	procGetDIBits              = modGdi32.NewProc("GetDIBits")
	procSetCursorPos           = modUser32.NewProc("SetCursorPos")
	procMouseEvent             = modUser32.NewProc("mouse_event")
	procKeybdEvent             = modUser32.NewProc("keybd_event")
	procMapVirtualKeyW         = modUser32.NewProc("MapVirtualKeyW")
	procSendInput              = modUser32.NewProc("SendInput")
)

type bitmapInfoHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

type bitmapInfo struct {
	BmiHeader bitmapInfoHeader
	BmiColors [1]uint32
}

func PrimaryScreen() (width, height int) {
	w, _, _ := procGetSystemMetrics.Call(0)
	h, _, _ := procGetSystemMetrics.Call(1)
	return int(int32(w)), int(int32(h))
}

// CaptureScreenJPEG grabs the primary display and encodes it as JPEG.
func CaptureScreenJPEG(quality int) ([]byte, int, int, error) {
	w, h := PrimaryScreen()
	if w <= 0 || h <= 0 {
		return nil, 0, 0, errors.New("no display available")
	}
	if quality <= 0 || quality > 95 {
		quality = 70
	}
	hdc, _, err := procGetDC.Call(0)
	if hdc == 0 {
		return nil, 0, 0, errString("GetDC", err)
	}
	defer procReleaseDC.Call(0, hdc)

	memDC, _, err := procCreateCompatibleDC.Call(hdc)
	if memDC == 0 {
		return nil, 0, 0, errString("CreateCompatibleDC", err)
	}
	defer procDeleteDC.Call(memDC)

	bmp, _, err := procCreateCompatibleBitmap.Call(hdc, uintptr(w), uintptr(h))
	if bmp == 0 {
		return nil, 0, 0, errString("CreateCompatibleBitmap", err)
	}
	old, _, _ := procSelectObject.Call(memDC, bmp)
	defer func() {
		procSelectObject.Call(memDC, old)
		procDeleteObject.Call(bmp)
	}()

	r1, _, err := procBitBlt.Call(memDC, 0, 0, uintptr(w), uintptr(h), hdc, 0, 0, uintptr(0x00CC0020|0x40000000))
	if r1 == 0 {
		return nil, 0, 0, errString("BitBlt", err)
	}
	// GetDIBits requires the bitmap not to be selected into any device context.
	// Put the original bitmap back before reading the pixels.
	procSelectObject.Call(memDC, old)

	buf := make([]byte, w*h*4)
	bmi := bitmapInfo{BmiHeader: bitmapInfoHeader{
		BiSize:        uint32(unsafe.Sizeof(bitmapInfoHeader{})),
		BiWidth:       int32(w),
		BiHeight:      int32(-h),
		BiPlanes:      1,
		BiBitCount:    32,
		BiCompression: 0, // BI_RGB
	}}
	r1, _, err = procGetDIBits.Call(memDC, bmp, 0, uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bmi)), 0)
	if r1 == 0 {
		return nil, 0, 0, errString("GetDIBits", err)
	}

	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		src := buf[y*w*4:]
		dst := img.Pix[y*img.Stride:]
		for x := 0; x < w; x++ {
			dst[0] = src[2]
			dst[1] = src[1]
			dst[2] = src[0]
			dst[3] = 255
			src = src[4:]
			dst = dst[4:]
		}
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, 0, 0, err
	}
	return out.Bytes(), w, h, nil
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

func mouseButtonFlags(button string) (down, up uintptr) {
	switch button {
	case "right":
		return 0x0008, 0x0010
	case "middle":
		return 0x0020, 0x0040
	default:
		return 0x0002, 0x0004
	}
}

// InputMouse injects a pointer event. Coordinates are normalized [0,1].
func InputMouse(x, y float64, action, button string, delta int) error {
	w, h := PrimaryScreen()
	if w <= 0 || h <= 0 {
		return errors.New("no display available")
	}
	px := int(clamp01(x) * float64(w-1))
	py := int(clamp01(y) * float64(h-1))
	down, up := mouseButtonFlags(button)
	switch action {
	case "move", "":
		r1, _, err := procSetCursorPos.Call(uintptr(px), uintptr(py))
		if r1 == 0 {
			return errString("SetCursorPos", err)
		}
	case "down":
		procSetCursorPos.Call(uintptr(px), uintptr(py))
		time.Sleep(10 * time.Millisecond)
		procMouseEvent.Call(down, 0, 0, 0, 0)
	case "up":
		procSetCursorPos.Call(uintptr(px), uintptr(py))
		time.Sleep(10 * time.Millisecond)
		procMouseEvent.Call(up, 0, 0, 0, 0)
	case "click":
		procSetCursorPos.Call(uintptr(px), uintptr(py))
		time.Sleep(15 * time.Millisecond)
		procMouseEvent.Call(down, 0, 0, 0, 0)
		time.Sleep(30 * time.Millisecond)
		procMouseEvent.Call(up, 0, 0, 0, 0)
	case "wheel":
		procMouseEvent.Call(0x0800, 0, 0, uintptr(uint32(int32(delta*120))), 0)
	default:
		return fmt.Errorf("unsupported mouse action %q", action)
	}
	return nil
}

func isExtendedKey(vk uint32) bool {
	switch vk {
	case 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E,
		0x5B, 0x5C, 0x5D, 0x6F, 0x90, 0xA3, 0xA5:
		return true
	}
	return false
}

// InputKey injects a virtual-key down/up/press event.
func InputKey(vk int, action string) error {
	if vk <= 0 || vk > 255 {
		return fmt.Errorf("invalid virtual key %d", vk)
	}
	scan, _, _ := procMapVirtualKeyW.Call(uintptr(vk), 0)
	flags := uintptr(0)
	if isExtendedKey(uint32(vk)) {
		flags |= 0x0001 // KEYEVENTF_EXTENDEDKEY
	}
	switch action {
	case "down":
		procKeybdEvent.Call(uintptr(vk), scan, flags, 0)
	case "up":
		procKeybdEvent.Call(uintptr(vk), scan, flags|0x0002, 0)
	case "press", "":
		procKeybdEvent.Call(uintptr(vk), scan, flags, 0)
		time.Sleep(10 * time.Millisecond)
		procKeybdEvent.Call(uintptr(vk), scan, flags|0x0002, 0)
	default:
		return fmt.Errorf("unsupported key action %q", action)
	}
	return nil
}

// InputText types arbitrary Unicode text using synthesized key events.
func InputText(text string) error {
	units := utf16.Encode([]rune(text))
	for _, u := range units {
		in := input{Type: 1, Ki: keybdInput{Scan: u, Flags: 0x0004}} // INPUT_KEYBOARD, KEYEVENTF_UNICODE
		r1, _, err := procSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
		if r1 == 0 {
			return errString("SendInput", err)
		}
		in.Ki.Flags |= 0x0002 // KEYEVENTF_KEYUP
		r1, _, err = procSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
		if r1 == 0 {
			return errString("SendInput", err)
		}
		time.Sleep(4 * time.Millisecond)
	}
	return nil
}
