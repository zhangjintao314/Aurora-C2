package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	"aurora-c2/pkg/ids"
	"aurora-c2/server/internal/store"
)

func generateLicenseKey() string {
	tok := strings.ToUpper(ids.Token(10))
	var b strings.Builder
	b.WriteString("AUR-")
	for i := 0; i < len(tok); i += 4 {
		if i > 0 {
			b.WriteByte('-')
		}
		b.WriteString(tok[i : i+4])
	}
	return b.String()
}

// parseExpiresAt returns (value, present, error). An empty string or JSON
// null clears the expiry.
func parseExpiresAt(raw json.RawMessage) (*time.Time, bool, error) {
	if len(raw) == 0 {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, true, errors.New("invalid expiresAt")
	}
	if strings.TrimSpace(s) == "" {
		return nil, true, nil
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return nil, true, errors.New("expiresAt must be an RFC3339 timestamp")
	}
	return &t, true, nil
}

type licenseCreateRequest struct {
	Name       string          `json:"name"`
	CustomerID string          `json:"customerId"`
	MaxAgents  int             `json:"maxAgents"`
	ExpiresAt  json.RawMessage `json:"expiresAt"`
	Notes      string          `json:"notes"`
}

func (s *Server) handleListLicenses(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	list, err := s.store.ListLicenses(r.Context(), scope)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list licenses")
		return
	}
	if u.Role != roleAdmin {
		for i := range list {
			list[i].Key = ""
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": list})
}

func (s *Server) handleCreateLicense(w http.ResponseWriter, r *http.Request, u *store.User) {
	var req licenseCreateRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len(req.Name) > 160 {
		writeError(w, http.StatusBadRequest, "license name is required")
		return
	}
	if req.MaxAgents == 0 {
		req.MaxAgents = 10
	}
	if req.MaxAgents < 1 || req.MaxAgents > 100000 {
		writeError(w, http.StatusBadRequest, "maxAgents must be between 1 and 100000")
		return
	}
	if !isGlobal(u) {
		if req.CustomerID != "" && req.CustomerID != u.CustomerID {
			writeError(w, http.StatusForbidden, "cannot create licenses for another customer")
			return
		}
		req.CustomerID = u.CustomerID
	}
	if req.CustomerID != "" && !s.isValidCustomer(req.CustomerID) {
		writeError(w, http.StatusBadRequest, "customer not found")
		return
	}
	expires, _, err := parseExpiresAt(req.ExpiresAt)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	lic := &store.License{
		ID:         ids.New(),
		CustomerID: req.CustomerID,
		Key:        generateLicenseKey(),
		Name:       req.Name,
		MaxAgents:  req.MaxAgents,
		ExpiresAt:  expires,
		Notes:      strings.TrimSpace(req.Notes),
		CreatedBy:  u.ID,
	}
	if err := s.store.CreateLicense(r.Context(), lic); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "license key collision, retry")
			return
		}
		writeError(w, http.StatusInternalServerError, "could not create license")
		return
	}
	created, err := s.store.GetLicense(r.Context(), lic.ID)
	if err != nil {
		created = lic
		created.Status = "active"
		created.CreatedAt = time.Now()
	}
	s.audit(r, u, "license.create", lic.ID, map[string]any{"name": lic.Name, "maxAgents": lic.MaxAgents, "customerId": lic.CustomerID})
	writeJSON(w, http.StatusCreated, map[string]any{"license": created})
}

type licenseUpdateRequest struct {
	Name       *string         `json:"name"`
	CustomerID *string         `json:"customerId"`
	MaxAgents  *int            `json:"maxAgents"`
	ExpiresAt  json.RawMessage `json:"expiresAt"`
	Notes      *string         `json:"notes"`
}

func (s *Server) handleUpdateLicense(w http.ResponseWriter, r *http.Request, u *store.User) {
	lic, err := s.store.GetLicense(r.Context(), r.PathValue("id"))
	if err != nil || !canAccessScope(u, lic.CustomerID) {
		writeStoreError(w, store.ErrNotFound, "license not found")
		return
	}
	var req licenseUpdateRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || len(name) > 160 {
			writeError(w, http.StatusBadRequest, "license name is required")
			return
		}
		lic.Name = name
	}
	if req.MaxAgents != nil {
		if *req.MaxAgents < 1 || *req.MaxAgents > 100000 {
			writeError(w, http.StatusBadRequest, "maxAgents must be between 1 and 100000")
			return
		}
		lic.MaxAgents = *req.MaxAgents
	}
	if req.Notes != nil {
		lic.Notes = strings.TrimSpace(*req.Notes)
	}
	if req.ExpiresAt != nil {
		expires, present, err := parseExpiresAt(req.ExpiresAt)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if present {
			lic.ExpiresAt = expires
		}
	}
	if req.CustomerID != nil {
		if !isGlobal(u) {
			if *req.CustomerID != "" && *req.CustomerID != u.CustomerID {
				writeError(w, http.StatusForbidden, "cannot move a license to another customer")
				return
			}
		} else if *req.CustomerID != lic.CustomerID {
			if *req.CustomerID != "" && !s.isValidCustomer(*req.CustomerID) {
				writeError(w, http.StatusBadRequest, "customer not found")
				return
			}
			if lic.BoundAgents > 0 {
				writeError(w, http.StatusConflict, "cannot change customer while agents are bound; revoke them first")
				return
			}
			builds, err := s.store.ListBuildsByLicense(r.Context(), lic.ID)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "could not check license builds")
				return
			}
			if len(builds) > 0 {
				writeError(w, http.StatusConflict, "cannot change customer while builds exist for this license")
				return
			}
			lic.CustomerID = *req.CustomerID
		}
	}
	if err := s.store.UpdateLicense(r.Context(), lic); err != nil {
		writeStoreError(w, err, "could not update license")
		return
	}
	updated, err := s.store.GetLicense(r.Context(), lic.ID)
	if err != nil {
		updated = lic
	}
	s.audit(r, u, "license.update", lic.ID, map[string]any{"name": lic.Name, "maxAgents": lic.MaxAgents})
	writeJSON(w, http.StatusOK, map[string]any{"license": updated})
}

func (s *Server) handleRevokeLicense(w http.ResponseWriter, r *http.Request, u *store.User) {
	lic, err := s.store.GetLicense(r.Context(), r.PathValue("id"))
	if err != nil || !canAccessScope(u, lic.CustomerID) {
		writeStoreError(w, store.ErrNotFound, "license not found")
		return
	}
	if err := s.store.SetLicenseStatus(r.Context(), lic.ID, "revoked"); err != nil {
		writeStoreError(w, err, "could not revoke license")
		return
	}
	s.hub.KickLicense(r.Context(), lic.ID, "license revoked")
	updated, _ := s.store.GetLicense(r.Context(), lic.ID)
	s.audit(r, u, "license.revoke", lic.ID, nil)
	writeJSON(w, http.StatusOK, map[string]any{"license": updated})
}

func (s *Server) handleActivateLicense(w http.ResponseWriter, r *http.Request, u *store.User) {
	lic, err := s.store.GetLicense(r.Context(), r.PathValue("id"))
	if err != nil || !canAccessScope(u, lic.CustomerID) {
		writeStoreError(w, store.ErrNotFound, "license not found")
		return
	}
	if err := s.store.SetLicenseStatus(r.Context(), lic.ID, "active"); err != nil {
		writeStoreError(w, err, "could not activate license")
		return
	}
	updated, _ := s.store.GetLicense(r.Context(), lic.ID)
	s.audit(r, u, "license.activate", lic.ID, nil)
	writeJSON(w, http.StatusOK, map[string]any{"license": updated})
}

func (s *Server) handleDeleteLicense(w http.ResponseWriter, r *http.Request, u *store.User) {
	lic, err := s.store.GetLicense(r.Context(), r.PathValue("id"))
	if err != nil || !canAccessScope(u, lic.CustomerID) {
		writeStoreError(w, store.ErrNotFound, "license not found")
		return
	}
	builds, err := s.store.ListBuildsByLicense(r.Context(), lic.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not check license builds")
		return
	}
	if err := s.store.DeleteLicense(r.Context(), lic.ID); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "license still has bound agents")
			return
		}
		writeStoreError(w, err, "could not delete license")
		return
	}
	for _, b := range builds {
		_ = os.Remove(b.Path)
	}
	s.audit(r, u, "license.delete", lic.ID, map[string]any{"name": lic.Name})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
