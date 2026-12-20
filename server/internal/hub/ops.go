package hub

import (
	"encoding/json"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type opsClient struct {
	hub    *Hub
	conn   *websocket.Conn
	send   chan []byte
	scope  string
	closed chan struct{}
	once   sync.Once
}

// AddOperator registers an authenticated control-panel WebSocket. Messages
// sent to the client are server-pushed events only.
func (h *Hub) AddOperator(conn *websocket.Conn, scope string) {
	c := &opsClient{
		hub:    h,
		conn:   conn,
		send:   make(chan []byte, 512),
		scope:  scope,
		closed: make(chan struct{}),
	}
	h.opsMu.Lock()
	h.ops[c] = struct{}{}
	h.opsMu.Unlock()

	go c.writeLoop()
	go c.readLoop()
}

func (c *opsClient) close() {
	c.once.Do(func() {
		close(c.closed)
		_ = c.conn.Close()
		c.hub.opsMu.Lock()
		delete(c.hub.ops, c)
		c.hub.opsMu.Unlock()
	})
}

func (c *opsClient) writeLoop() {
	for {
		select {
		case <-c.closed:
			return
		case msg := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(15 * time.Second))
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				c.close()
				return
			}
		}
	}
}

func (c *opsClient) readLoop() {
	for {
		if _, _, err := c.conn.ReadMessage(); err != nil {
			c.close()
			return
		}
	}
}

// Broadcast pushes a JSON event to connected operators that are allowed to
// see the given customer scope. A client with an empty scope is a global
// user and receives every event; a tenant client receives only events whose
// scope exactly matches its own customer.
func (h *Hub) Broadcast(scope string, message any) {
	raw, err := json.Marshal(message)
	if err != nil {
		return
	}
	h.opsMu.Lock()
	clients := make([]*opsClient, 0, len(h.ops))
	for c := range h.ops {
		clients = append(clients, c)
	}
	h.opsMu.Unlock()
	for _, c := range clients {
		// Global clients (empty scope) receive every event. Tenant clients only
		// receive events for their own customer; events for global (customer-less)
		// agents must never leak to a tenant.
		if c.scope != "" && c.scope != scope {
			continue
		}
		select {
		case <-c.closed:
		case c.send <- raw:
		default:
			// Slow consumer: drop the event rather than blocking agent I/O.
		}
	}
}
