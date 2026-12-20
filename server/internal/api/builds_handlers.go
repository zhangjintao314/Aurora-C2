package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"aurora-c2/pkg/ids"
	"aurora-c2/server/internal/builder"
	"aurora-c2/server/internal/config"
	"aurora-c2/server/internal/store"
)

func (s *Server) handleListBuilds(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	limit := atoiDefault(r.URL.Query().Get("limit"), 100)
	items, err := s.store.ListBuilds(r.Context(), scope, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list builds")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateBuild(w http.ResponseWriter, r *http.Request, u *store.User) {
	var req builder.Request
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	if strings.TrimSpace(req.LicenseID) == "" {
		writeError(w, http.StatusBadRequest, "licenseId is required")
		return
	}
	lic, err := s.store.GetLicense(r.Context(), req.LicenseID)
	if err != nil || !canAccessScope(u, lic.CustomerID) {
		writeError(w, http.StatusNotFound, "license not found")
		return
	}
	if lic.Status != "active" {
		writeError(w, http.StatusBadRequest, "license is not active")
		return
	}
	if lic.ExpiresAt != nil && time.Now().After(*lic.ExpiresAt) {
		writeError(w, http.StatusBadRequest, "license has expired")
		return
	}
	if strings.TrimSpace(req.ServerURL) == "" {
		req.ServerURL = s.cfg.PublicURL
	}
	if strings.TrimSpace(req.ServerURL) == "" {
		writeError(w, http.StatusBadRequest, "serverUrl is required when the control plane has no AURORA_PUBLIC_URL configured")
		return
	}
	req.ServerURL = strings.TrimRight(strings.TrimSpace(req.ServerURL), "/")
	if err := config.ValidateServerURL(req.ServerURL); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Name == "" {
		req.Name = "agent"
	}
	if len(req.Name) > 120 {
		writeError(w, http.StatusBadRequest, "name is too long")
		return
	}
	if req.StartupDelaySec < 0 || req.StartupDelaySec > 86400 {
		writeError(w, http.StatusBadRequest, "startupDelaySec is out of range")
		return
	}
	if req.HeartbeatSec < 0 || req.HeartbeatSec > 3600 {
		writeError(w, http.StatusBadRequest, "heartbeatSec is out of range")
		return
	}
	if !s.builder.Available() {
		writeError(w, http.StatusServiceUnavailable, "agent template is not available; build it with scripts/build-agent.ps1")
		return
	}
	id := ids.New()
	res, err := s.builder.Build(id, req, lic.Key)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "build failed")
		return
	}
	optionsReq := req
	optionsReq.IconBase64 = "" // do not persist the icon blob
	options, _ := json.Marshal(optionsReq)
	b := &store.Build{
		ID:         id,
		Name:       req.Name,
		LicenseID:  lic.ID,
		CustomerID: lic.CustomerID,
		ServerURL:  req.ServerURL,
		Options:    options,
		Path:       res.Path,
		Size:       res.Size,
		SHA256:     res.SHA256,
		CreatedBy:  u.ID,
		CreatedAt:  time.Now(),
	}
	if err := s.store.CreateBuild(r.Context(), b); err != nil {
		writeError(w, http.StatusInternalServerError, "could not save build record")
		return
	}
	s.audit(r, u, "build.create", b.ID, map[string]any{"name": b.Name, "licenseId": b.LicenseID, "serverUrl": b.ServerURL, "hasIcon": req.IconBase64 != ""})
	writeJSON(w, http.StatusCreated, map[string]any{"build": b})
}

func (s *Server) handleDownloadBuild(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	b, err := s.store.GetBuild(r.Context(), r.PathValue("id"), scope)
	if err != nil {
		writeStoreError(w, err, "could not load build")
		return
	}
	serveDownload(w, r, b.Path, b.Name+".exe", "application/vnd.microsoft.portable-executable")
}
