package hub

import (
	"encoding/json"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"aurora-c2/pkg/ids"
	"aurora-c2/pkg/protocol"
)

type liveSession struct {
	hub        *Hub
	id         string
	agentID    string
	customerID string
	conn       *websocket.Conn
	send       chan []byte
	closed     chan struct{}
	once       sync.Once
}

type liveInput struct {
	Type    string  `json:"type"`
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
	Action  string  `json:"action"`
	Button  string  `json:"button"`
	Delta   int     `json:"delta"`
	VK      int     `json:"vk"`
	Text    string  `json:"text"`
	FPS     int     `json:"fps"`
	Quality int     `json:"quality"`
}

// OpenLive starts a live desktop session and blocks until the operator
// disconnects or the stream ends.
func (h *Hub) OpenLive(agentID, customerID string, conn *websocket.Conn) error {
	c := h.connection(agentID)
	if c == nil {
		return ErrAgentOffline
	}
	id := ids.New()
	s := &liveSession{
		hub:        h,
		id:         id,
		agentID:    agentID,
		customerID: customerID,
		conn:       conn,
		send:       make(chan []byte, 64),
		closed:     make(chan struct{}),
	}
	h.liveMu.Lock()
	h.live[id] = s
	h.liveMu.Unlock()

	if _, err := h.sendEphemeral(c, protocol.CmdDisplayStart, protocol.DisplayStartArgs{
		SessionID: id, FPS: 2, Quality: 55,
	}, false); err != nil {
		h.removeLive(s)
		_ = conn.Close()
		return err
	}
	ready, _ := json.Marshal(map[string]any{"type": "ready", "sessionId": id})
	select {
	case s.send <- ready:
	default:
	}

	go s.writeLoop()
	s.readLoop()
	s.close()
	return nil
}

func (h *Hub) removeLive(s *liveSession) {
	h.liveMu.Lock()
	delete(h.live, s.id)
	h.liveMu.Unlock()
}

func (s *liveSession) close() {
	s.once.Do(func() {
		close(s.closed)
		_ = s.conn.Close()
		s.hub.removeLive(s)
		if c := s.hub.connection(s.agentID); c != nil {
			_, _ = s.hub.sendEphemeral(c, protocol.CmdDisplayStop, protocol.DisplayStopArgs{SessionID: s.id}, true)
		}
	})
}

func (s *liveSession) writeLoop() {
	for {
		select {
		case <-s.closed:
			return
		case msg := <-s.send:
			_ = s.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := s.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				s.close()
				return
			}
		}
	}
}

func (s *liveSession) readLoop() {
	for {
		mt, data, err := s.conn.ReadMessage()
		if err != nil {
			return
		}
		if mt != websocket.TextMessage {
			continue
		}
		var in liveInput
		if err := json.Unmarshal(data, &in); err != nil {
			continue
		}
		c := s.hub.connection(s.agentID)
		if c == nil {
			return
		}
		switch in.Type {
		case "mouse":
			_, _ = s.hub.sendEphemeral(c, protocol.CmdInputMouse, protocol.InputMouse{
				SessionID: s.id, X: in.X, Y: in.Y, Action: in.Action, Button: in.Button, Delta: in.Delta,
			}, true)
		case "key":
			_, _ = s.hub.sendEphemeral(c, protocol.CmdInputKey, protocol.InputKey{
				SessionID: s.id, VK: in.VK, Action: in.Action,
			}, true)
		case "text":
			_, _ = s.hub.sendEphemeral(c, protocol.CmdInputText, protocol.InputText{
				SessionID: s.id, Text: in.Text,
			}, true)
		case "stop":
			return
		}
	}
}

func (h *Hub) handleDisplayFrame(c *agentConn, ev *protocol.Event) {
	var f protocol.DisplayFrame
	if err := json.Unmarshal(ev.Data, &f); err != nil {
		return
	}
	h.liveMu.RLock()
	s := h.live[f.SessionID]
	h.liveMu.RUnlock()
	if s == nil || s.agentID != c.id {
		return
	}
	msg, err := json.Marshal(map[string]any{
		"type": "frame", "width": f.Width, "height": f.Height, "data": f.Data, "ts": f.TS,
	})
	if err != nil {
		return
	}
	select {
	case <-s.closed:
	case s.send <- msg:
	default:
		// Drop a frame when the operator link is slow.
	}
}

func (h *Hub) closeLiveForAgent(agentID string) {
	h.liveMu.RLock()
	var sessions []*liveSession
	for _, s := range h.live {
		if s.agentID == agentID {
			sessions = append(sessions, s)
		}
	}
	h.liveMu.RUnlock()
	for _, s := range sessions {
		s.close()
	}
}
