// Package api implements the Aurora C2 HTTP/WebSocket control-plane API.
package api

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"aurora-c2/server/internal/auth"
	"aurora-c2/server/internal/builder"
	"aurora-c2/server/internal/config"
	"aurora-c2/server/internal/hub"
	"aurora-c2/server/internal/store"
)

type Server struct {
	cfg     *config.Config
	log     *slog.Logger
	store   *store.Store
	hub     *hub.Hub
	authMgr *auth.Manager
	builder *builder.Builder
	limiter *loginLimiter
}

func New(cfg *config.Config, log *slog.Logger, st *store.Store, h *hub.Hub, b *builder.Builder, am *auth.Manager) *Server {
	return &Server{
		cfg:     cfg,
		log:     log,
		store:   st,
		hub:     h,
		authMgr: am,
		builder: b,
		limiter: newLoginLimiter(10, 5*time.Minute),
	}
}

type authHandler func(w http.ResponseWriter, r *http.Request, u *store.User)

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.routes(mux)
	var h http.Handler = mux
	h = s.corsMiddleware(h)
	h = s.logMiddleware(h)
	return h
}

func (s *Server) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("POST /api/auth/login", s.handleLogin)

	mux.HandleFunc("GET /api/auth/me", s.auth(s.handleMe, roleViewer))
	mux.HandleFunc("POST /api/auth/change-password", s.auth(s.handleChangePassword, roleViewer))
	mux.HandleFunc("POST /api/auth/logout", s.auth(s.handleLogout, roleViewer))

	mux.HandleFunc("GET /api/stats", s.auth(s.handleStats, roleViewer))

	// customers
	mux.HandleFunc("GET /api/customers", s.auth(s.handleListCustomers, roleAdmin))
	mux.HandleFunc("POST /api/customers", s.auth(s.handleCreateCustomer, roleAdmin))
	mux.HandleFunc("PATCH /api/customers/{id}", s.auth(s.handleUpdateCustomer, roleAdmin))
	mux.HandleFunc("DELETE /api/customers/{id}", s.auth(s.handleDeleteCustomer, roleAdmin))

	// users
	mux.HandleFunc("GET /api/users", s.auth(s.handleListUsers, roleAdmin))
	mux.HandleFunc("POST /api/users", s.auth(s.handleCreateUser, roleAdmin))
	mux.HandleFunc("PATCH /api/users/{id}", s.auth(s.handleUpdateUser, roleAdmin))
	mux.HandleFunc("DELETE /api/users/{id}", s.auth(s.handleDeleteUser, roleAdmin))

	// licenses
	mux.HandleFunc("GET /api/licenses", s.auth(s.handleListLicenses, roleOperator))
	mux.HandleFunc("POST /api/licenses", s.auth(s.handleCreateLicense, roleAdmin))
	mux.HandleFunc("PATCH /api/licenses/{id}", s.auth(s.handleUpdateLicense, roleAdmin))
	mux.HandleFunc("POST /api/licenses/{id}/revoke", s.auth(s.handleRevokeLicense, roleAdmin))
	mux.HandleFunc("POST /api/licenses/{id}/activate", s.auth(s.handleActivateLicense, roleAdmin))
	mux.HandleFunc("DELETE /api/licenses/{id}", s.auth(s.handleDeleteLicense, roleAdmin))

	// agents
	mux.HandleFunc("GET /api/agents", s.auth(s.handleListAgents, roleViewer))
	mux.HandleFunc("GET /api/agents/{id}", s.auth(s.handleGetAgent, roleViewer))
	mux.HandleFunc("DELETE /api/agents/{id}", s.auth(s.handleDeleteAgent, roleAdmin))
	mux.HandleFunc("POST /api/agents/{id}/command", s.auth(s.handleAgentCommand, roleOperator))
	mux.HandleFunc("POST /api/agents/{id}/rpc", s.auth(s.handleAgentRPC, roleOperator))
	mux.HandleFunc("GET /api/agents/{id}/commands", s.auth(s.handleListCommands, roleViewer))
	mux.HandleFunc("GET /api/agents/{id}/events", s.auth(s.handleListEvents, roleViewer))
	mux.HandleFunc("GET /api/agents/{id}/artifacts", s.auth(s.handleAgentArtifacts, roleViewer))
	mux.HandleFunc("GET /api/agents/{id}/keylogs", s.auth(s.handleListKeylogs, roleViewer))
	mux.HandleFunc("DELETE /api/agents/{id}/keylogs", s.auth(s.handleClearKeylogs, roleOperator))
	mux.HandleFunc("POST /api/agents/{id}/upload", s.auth(s.handleAgentUpload, roleOperator))
	mux.HandleFunc("POST /api/agents/{id}/proxy/start", s.auth(s.handleProxyStart, roleOperator))
	mux.HandleFunc("POST /api/agents/{id}/forward/start", s.auth(s.handleForwardStart, roleOperator))
	mux.HandleFunc("POST /api/agents/{id}/proxy/stop", s.auth(s.handleProxyStop, roleOperator))
	mux.HandleFunc("GET /api/agents/{id}/proxy", s.auth(s.handleProxyStatus, roleViewer))
	mux.HandleFunc("POST /api/agents/{id}/disconnect", s.auth(s.handleAgentDisconnect, roleOperator))

	// artifacts
	mux.HandleFunc("GET /api/artifacts", s.auth(s.handleListArtifacts, roleViewer))
	mux.HandleFunc("GET /api/artifacts/{id}/download", s.auth(s.handleDownloadArtifact, roleViewer))
	mux.HandleFunc("DELETE /api/artifacts/{id}", s.auth(s.handleDeleteArtifact, roleOperator))

	// builds
	mux.HandleFunc("GET /api/builds", s.auth(s.handleListBuilds, roleOperator))
	mux.HandleFunc("POST /api/builds", s.auth(s.handleCreateBuild, roleOperator))
	mux.HandleFunc("GET /api/builds/{id}/download", s.auth(s.handleDownloadBuild, roleOperator))

	// audit
	mux.HandleFunc("GET /api/audit", s.auth(s.handleListAudit, roleAdmin))

	// websockets
	mux.HandleFunc("/ws/agent", s.hub.HandleAgentWS)
	mux.HandleFunc("/api/ws/ops", s.handleOpsWS)
	mux.HandleFunc("/api/ws/live", s.handleLiveWS)
}

// ---------------------------------------------------------------- middleware

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

// Hijack lets WebSocket upgrades pass through the logging wrapper.
func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("hijack not supported")
	}
	return h.Hijack()
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (s *Server) logMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: 200}
		next.ServeHTTP(sw, r)
		s.log.Info("http", "method", r.Method, "path", r.URL.Path, "status", sw.status,
			"dur_ms", time.Since(start).Milliseconds(), "remote", s.clientIP(r))
	})
}

func (s *Server) originAllowed(origin string) bool {
	if origin == "" {
		return true
	}
	for _, allowed := range s.cfg.CORSOrigins {
		if allowed == "*" || strings.EqualFold(allowed, origin) {
			return true
		}
	}
	return false
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && s.originAllowed(origin) {
			if s.cfg.CORSOrigins[0] == "*" {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			} else {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
			}
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Max-Age", "600")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

const (
	roleViewer   = "viewer"
	roleOperator = "operator"
	roleAdmin    = "admin"
)

func roleRank(role string) int {
	switch role {
	case roleViewer:
		return 1
	case roleOperator:
		return 2
	case roleAdmin:
		return 3
	default:
		return 0
	}
}

func (s *Server) bearer(r *http.Request) string {
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authz) > 7 && strings.EqualFold(authz[:7], "Bearer ") {
		return strings.TrimSpace(authz[7:])
	}
	return ""
}

func (s *Server) userFromToken(token string) (*store.User, error) {
	if token == "" {
		return nil, errors.New("missing token")
	}
	claims, err := s.authMgr.Parse(token)
	if err != nil {
		return nil, err
	}
	u, err := s.store.GetUserByID(context.Background(), claims.UserID)
	if err != nil {
		return nil, err
	}
	if u.Disabled {
		return nil, errors.New("account disabled")
	}
	return u, nil
}

func (s *Server) auth(h authHandler, minRole string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := s.userFromToken(s.bearer(r))
		if err != nil {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		if roleRank(u.Role) < roleRank(minRole) {
			writeError(w, http.StatusForbidden, "insufficient permissions")
			return
		}
		h(w, r, u)
	}
}

func (s *Server) authenticateToken(token string) (*store.User, error) {
	return s.userFromToken(token)
}

// ---------------------------------------------------------------- helpers

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func writeStoreError(w http.ResponseWriter, err error, fallback string) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "conflict")
	default:
		writeError(w, http.StatusInternalServerError, fallback)
	}
}

func decodeJSON(r *http.Request, v any) error {
	if r.Body == nil {
		return errors.New("empty body")
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 2<<20))
	dec.DisallowUnknownFields()
	return dec.Decode(v)
}

func isGlobal(u *store.User) bool { return u.CustomerID == "" }

func canAccessScope(u *store.User, scope string) bool {
	return u.CustomerID == "" || u.CustomerID == scope
}

func (s *Server) agentForUser(r *http.Request, u *store.User, id string) (*store.Agent, error) {
	agent, err := s.store.GetAgent(r.Context(), id)
	if err != nil {
		return nil, err
	}
	if !canAccessScope(u, agent.CustomerID) {
		return nil, store.ErrNotFound
	}
	return agent, nil
}

func (s *Server) clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host := r.RemoteAddr
	if i := strings.LastIndex(host, ":"); i > 0 {
		host = host[:i]
	}
	return host
}

func (s *Server) audit(r *http.Request, u *store.User, action, target string, details any) {
	_ = s.store.InsertAudit(r.Context(), store.AuditInput{
		ActorID:    u.ID,
		ActorEmail: u.Email,
		Action:     action,
		Target:     target,
		Details:    details,
		IP:         s.clientIP(r),
	})
}

func (s *Server) isValidCustomer(id string) bool {
	if id == "" {
		return true
	}
	_, err := s.store.GetCustomer(context.Background(), id)
	return err == nil
}

// ---------------------------------------------------------------- login limiter

type loginLimiter struct {
	mu       sync.Mutex
	max      int
	window   time.Duration
	failures map[string][]time.Time
}

func newLoginLimiter(max int, window time.Duration) *loginLimiter {
	return &loginLimiter{max: max, window: window, failures: map[string][]time.Time{}}
}

func (l *loginLimiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	cutoff := now.Add(-l.window)
	list := l.failures[key]
	kept := list[:0]
	for _, t := range list {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	l.failures[key] = kept
	return len(kept) < l.max
}

func (l *loginLimiter) fail(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures[key] = append(l.failures[key], time.Now())
}

func (l *loginLimiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.failures, key)
}


