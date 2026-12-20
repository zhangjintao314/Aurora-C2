package api

import (
	"net/http"
	"time"

	"github.com/gorilla/websocket"
)

func (s *Server) wsUpgrader() *websocket.Upgrader {
	return &websocket.Upgrader{
		ReadBufferSize:  16 * 1024,
		WriteBufferSize: 16 * 1024,
		CheckOrigin:     func(*http.Request) bool { return true },
	}
}

// handleOpsWS serves the server-push event stream for the control panel.
func (s *Server) handleOpsWS(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateToken(r.URL.Query().Get("token"))
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	conn, err := s.wsUpgrader().Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.hub.AddOperator(conn, u.CustomerID)
}

// handleLiveWS proxies a live desktop session between the browser and agent.
func (s *Server) handleLiveWS(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateToken(r.URL.Query().Get("token"))
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if roleRank(u.Role) < roleRank(roleOperator) {
		writeError(w, http.StatusForbidden, "insufficient permissions")
		return
	}
	agentID := r.URL.Query().Get("agentId")
	agent, err := s.store.GetAgent(r.Context(), agentID)
	if err != nil || !canAccessScope(u, agent.CustomerID) {
		writeError(w, http.StatusNotFound, "agent not found")
		return
	}
	if !s.hub.IsOnline(agent.ID) {
		writeError(w, http.StatusConflict, "agent is offline")
		return
	}
	conn, err := s.wsUpgrader().Upgrade(w, r, nil)
	if err != nil {
		return
	}
	_ = conn.SetReadDeadline(time.Time{})
	if err := s.hub.OpenLive(agent.ID, agent.CustomerID, conn); err != nil {
		_ = conn.Close()
	}
}
