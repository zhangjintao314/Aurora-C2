package api

import (
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"aurora-c2/server/internal/store"
)

func (s *Server) handleStats(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	st, err := s.store.Stats(r.Context(), scope)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not load stats")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"stats": st, "templateAvailable": s.builder.Available()})
}

func (s *Server) handleListArtifacts(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	limit := atoiDefault(r.URL.Query().Get("limit"), 100)
	items, err := s.store.ListArtifacts(r.Context(), r.URL.Query().Get("agentId"), scope, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list artifacts")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDownloadArtifact(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	a, err := s.store.GetArtifact(r.Context(), r.PathValue("id"), scope)
	if err != nil {
		writeStoreError(w, err, "could not load artifact")
		return
	}
	serveDownload(w, r, a.Path, a.Name, a.Mime)
}

func (s *Server) handleDeleteArtifact(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	a, err := s.store.GetArtifact(r.Context(), r.PathValue("id"), scope)
	if err != nil {
		writeStoreError(w, err, "could not load artifact")
		return
	}
	if _, err := s.store.DeleteArtifact(r.Context(), a.ID); err != nil {
		writeStoreError(w, err, "could not delete artifact")
		return
	}
	_ = os.Remove(a.Path)
	s.audit(r, u, "artifact.delete", a.ID, map[string]any{"name": a.Name, "agentId": a.AgentID})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListAudit(w http.ResponseWriter, r *http.Request, u *store.User) {
	if !isGlobal(u) {
		writeError(w, http.StatusForbidden, "audit log is restricted to global administrators")
		return
	}
	limit := atoiDefault(r.URL.Query().Get("limit"), 200)
	items, err := s.store.ListAudit(r.Context(), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not load audit log")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func serveDownload(w http.ResponseWriter, r *http.Request, path, name, contentType string) {
	f, err := os.Open(path)
	if err != nil {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = filepath.Base(path)
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, name, st.ModTime(), f)
}
