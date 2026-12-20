//go:build windows

package win

import (
	"os"
	"strings"

	"golang.org/x/sys/windows/registry"
)

// EnvCheck is the result of basic anti-analysis environment checks.
type EnvCheck struct {
	Suspicious   bool
	Reasons      []string
	Manufacturer string
	Model        string
}

func regString(root registry.Key, path, name string) string {
	k, err := registry.OpenKey(root, path, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, err := k.GetStringValue(name)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}

// CheckEnvironment inspects BIOS/hardware identifiers for common virtual
// machine signatures.
func CheckEnvironment() EnvCheck {
	out := EnvCheck{}
	bios := `HARDWARE\DESCRIPTION\System\BIOS`
	out.Manufacturer = regString(registry.LOCAL_MACHINE, bios, "SystemManufacturer")
	out.Model = regString(registry.LOCAL_MACHINE, bios, "SystemProductName")
	biosVersion := regString(registry.LOCAL_MACHINE, bios, "BIOSVersion")
	board := regString(registry.LOCAL_MACHINE, bios, "BaseBoardManufacturer")
	combined := strings.ToLower(strings.Join([]string{out.Manufacturer, out.Model, biosVersion, board,
		os.Getenv("COMPUTERNAME")}, " "))
	for _, token := range []string{"vmware", "virtualbox", "innotek", "vbox", "qemu", "xen", "parallels",
		"bochs", "kvm", "microsoft corporation virtual machine", "virtual machine"} {
		if strings.Contains(combined, token) {
			out.Suspicious = true
			out.Reasons = append(out.Reasons, "hardware identifier contains "+token)
		}
	}
	if out.Reasons == nil {
		out.Reasons = []string{}
	}
	return out
}
