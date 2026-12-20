// Package peicon replaces the icon resources of a Windows PE executable.
package peicon

import (
	"bytes"
	"errors"
	"fmt"

	"github.com/tc-hib/winres"
)

// ApplyICO replaces every icon group in tmpl with the ICO image. If the
// executable has no resource section, a new one is added.
func ApplyICO(tmpl, icoBytes []byte) ([]byte, error) {
	if len(icoBytes) == 0 || len(icoBytes) > 1<<20 {
		return nil, errors.New("icon must be between 1 byte and 1 MiB")
	}
	icon, err := winres.LoadICO(bytes.NewReader(icoBytes))
	if err != nil {
		return nil, fmt.Errorf("invalid ICO image: %w", err)
	}
	rs, err := winres.LoadFromEXE(bytes.NewReader(tmpl))
	if err != nil {
		if !errors.Is(err, winres.ErrNoResources) {
			return nil, fmt.Errorf("read executable resources: %w", err)
		}
		rs = &winres.ResourceSet{}
	}
	var groups []winres.Identifier
	rs.WalkType(winres.RT_GROUP_ICON, func(resID winres.Identifier, _ uint16, _ []byte) bool {
		groups = append(groups, resID)
		return true
	})
	if len(groups) == 0 {
		groups = []winres.Identifier{winres.ID(1)}
	}
	for _, id := range groups {
		if err := rs.SetIcon(id, icon); err != nil {
			return nil, fmt.Errorf("set icon: %w", err)
		}
	}
	var out bytes.Buffer
	if err := rs.WriteToEXE(&out, bytes.NewReader(tmpl)); err != nil {
		return nil, fmt.Errorf("write executable icon: %w", err)
	}
	return out.Bytes(), nil
}
