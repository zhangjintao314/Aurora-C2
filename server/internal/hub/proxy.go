package hub

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"aurora-c2/pkg/ids"
	"aurora-c2/pkg/protocol"
)

// ProxyInfo describes a listener allocated to an agent: either a reverse
// SOCKS5 proxy or a fixed TCP port forward.
type ProxyInfo struct {
	AgentID    string `json:"agentId"`
	Type       string `json:"type"` // "socks5" or "forward"
	Bind       string `json:"bind"`
	Port       int    `json:"port"`
	RemoteHost string `json:"remoteHost,omitempty"`
	RemotePort int    `json:"remotePort,omitempty"`
}

type proxyServer struct {
	agentID    string
	customerID string
	ln         net.Listener
	port       int
	mode       string // "socks5" or "forward"
	remoteHost string
	remotePort int
	closed     chan struct{}
	once       sync.Once
}

func (s *proxyServer) info(bind string) *ProxyInfo {
	info := &ProxyInfo{AgentID: s.agentID, Type: s.mode, Bind: bind, Port: s.port}
	if s.mode == "forward" {
		info.RemoteHost = s.remoteHost
		info.RemotePort = s.remotePort
	}
	return info
}

func (s *proxyServer) close() {
	s.once.Do(func() {
		close(s.closed)
		_ = s.ln.Close()
	})
}

type tunnel struct {
	id         string
	agentID    string
	customerID string
	conn       net.Conn
	opened     chan string
	ready      chan struct{}
	readyOnce  sync.Once
	closed     chan struct{}
	closeOnce  sync.Once
}

func (t *tunnel) markReady() {
	t.readyOnce.Do(func() { close(t.ready) })
}

// ProxyManager exposes per-agent SOCKS5 listeners that tunnel CONNECT
// requests through the agent's C2 connection.
type ProxyManager struct {
	hub              *Hub
	bind             string
	portMin, portMax int

	mu      sync.Mutex
	servers map[string]*proxyServer
	tunnels map[string]*tunnel
}

func newProxyManager(h *Hub, bind string, portMin, portMax int) *ProxyManager {
	return &ProxyManager{
		hub:     h,
		bind:    bind,
		portMin: portMin,
		portMax: portMax,
		servers: map[string]*proxyServer{},
		tunnels: map[string]*tunnel{},
	}
}

func (pm *ProxyManager) listenPort(want int) (net.Listener, int, error) {
	if want > 0 {
		ln, err := net.Listen("tcp", net.JoinHostPort(pm.bind, strconv.Itoa(want)))
		if err != nil {
			return nil, 0, fmt.Errorf("listen on %d: %w", want, err)
		}
		return ln, want, nil
	}
	for p := pm.portMin; p <= pm.portMax; p++ {
		ln, err := net.Listen("tcp", net.JoinHostPort(pm.bind, strconv.Itoa(p)))
		if err == nil {
			return ln, p, nil
		}
	}
	return nil, 0, errors.New("no free proxy port in configured range")
}

// Start allocates a reverse SOCKS5 listener for an agent. Calling it twice
// returns the existing listener information.
func (pm *ProxyManager) Start(agentID, customerID string) (*ProxyInfo, error) {
	pm.mu.Lock()
	if srv, ok := pm.servers[agentID]; ok {
		if srv.mode == "socks5" {
			info := srv.info(pm.bind)
			pm.mu.Unlock()
			return info, nil
		}
		pm.mu.Unlock()
		return nil, errors.New("a forward listener is already running for this agent")
	}
	ln, port, err := pm.listenPort(0)
	if err != nil {
		pm.mu.Unlock()
		return nil, err
	}
	srv := &proxyServer{agentID: agentID, customerID: customerID, ln: ln, port: port, mode: "socks5", closed: make(chan struct{})}
	pm.servers[agentID] = srv
	pm.mu.Unlock()

	go pm.acceptLoop(srv)
	return srv.info(pm.bind), nil
}

// StartForward allocates a fixed TCP port-forward listener. Connections to the
// local port are dialed by the agent at remoteHost:remotePort. Only one
// listener (SOCKS5 or forward) can be active per agent at a time.
func (pm *ProxyManager) StartForward(agentID, customerID, remoteHost string, remotePort, localPort int) (*ProxyInfo, error) {
	remoteHost = strings.TrimSpace(remoteHost)
	if remoteHost == "" || remotePort < 1 || remotePort > 65535 {
		return nil, errors.New("remote target must have a host and a port between 1 and 65535")
	}
	if localPort < 0 || localPort > 65535 {
		return nil, errors.New("local port must be between 0 and 65535")
	}
	pm.mu.Lock()
	if srv, ok := pm.servers[agentID]; ok {
		if srv.mode == "forward" && srv.remoteHost == remoteHost && srv.remotePort == remotePort &&
			(localPort == 0 || localPort == srv.port) {
			info := srv.info(pm.bind)
			pm.mu.Unlock()
			return info, nil
		}
		pm.mu.Unlock()
		return nil, errors.New("another listener is already running for this agent; stop it first")
	}
	ln, port, err := pm.listenPort(localPort)
	if err != nil {
		pm.mu.Unlock()
		return nil, err
	}
	srv := &proxyServer{
		agentID:    agentID,
		customerID: customerID,
		ln:         ln,
		port:       port,
		mode:       "forward",
		remoteHost: remoteHost,
		remotePort: remotePort,
		closed:     make(chan struct{}),
	}
	pm.servers[agentID] = srv
	pm.mu.Unlock()

	go pm.acceptLoop(srv)
	return srv.info(pm.bind), nil
}

// Stop closes an agent's SOCKS5 listener and all of its tunnels.
func (pm *ProxyManager) Stop(agentID string) bool {
	pm.mu.Lock()
	srv := pm.servers[agentID]
	if srv != nil {
		delete(pm.servers, agentID)
	}
	pm.mu.Unlock()
	if srv != nil {
		srv.close()
	}
	pm.finishTunnelsForAgent(agentID)
	return srv != nil
}

// CleanupAgent releases everything held for an agent that disconnected.
func (pm *ProxyManager) CleanupAgent(agentID string) {
	pm.Stop(agentID)
}

// Status returns the listener information for an agent, or nil.
func (pm *ProxyManager) Status(agentID string) *ProxyInfo {
	pm.mu.Lock()
	defer pm.mu.Unlock()
	if srv, ok := pm.servers[agentID]; ok {
		return srv.info(pm.bind)
	}
	return nil
}

func (pm *ProxyManager) acceptLoop(srv *proxyServer) {
	for {
		conn, err := srv.ln.Accept()
		if err != nil {
			return
		}
		if srv.mode == "forward" {
			go pm.handleForwardConn(srv, conn)
		} else {
			go pm.handleSOCKS(srv, conn)
		}
	}
}

func (pm *ProxyManager) getTunnel(id string) *tunnel {
	pm.mu.Lock()
	defer pm.mu.Unlock()
	return pm.tunnels[id]
}

func (pm *ProxyManager) handleSOCKS(srv *proxyServer, client net.Conn) {
	defer client.Close()
	_ = client.SetDeadline(time.Now().Add(20 * time.Second))
	br := bufio.NewReader(client)

	head := make([]byte, 2)
	if _, err := io.ReadFull(br, head); err != nil || head[0] != 5 {
		return
	}
	methods := make([]byte, int(head[1]))
	if _, err := io.ReadFull(br, methods); err != nil {
		return
	}
	noAuth := false
	for _, m := range methods {
		if m == 0 {
			noAuth = true
		}
	}
	if !noAuth {
		_, _ = client.Write([]byte{5, 0xff})
		return
	}
	if _, err := client.Write([]byte{5, 0}); err != nil {
		return
	}

	req := make([]byte, 4)
	if _, err := io.ReadFull(br, req); err != nil || req[0] != 5 {
		return
	}
	if req[1] != 1 { // CONNECT only
		pm.socksReply(client, 0x07)
		return
	}
	var host string
	switch req[3] {
	case 1:
		b := make([]byte, 4)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	case 3:
		l := make([]byte, 1)
		if _, err := io.ReadFull(br, l); err != nil {
			return
		}
		b := make([]byte, int(l[0]))
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = string(b)
	case 4:
		b := make([]byte, 16)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	default:
		return
	}
	pb := make([]byte, 2)
	if _, err := io.ReadFull(br, pb); err != nil {
		return
	}
	port := int(binary.BigEndian.Uint16(pb))

	t := &tunnel{
		id:         ids.New(),
		agentID:    srv.agentID,
		customerID: srv.customerID,
		conn:       client,
		opened:     make(chan string, 1),
		ready:      make(chan struct{}),
		closed:     make(chan struct{}),
	}
	pm.mu.Lock()
	pm.tunnels[t.id] = t
	pm.mu.Unlock()
	defer pm.finishTunnel(t, true)

	c := pm.hub.connection(srv.agentID)
	if c == nil {
		pm.socksReply(client, 0x01)
		return
	}
	if _, err := pm.hub.sendEphemeral(c, protocol.CmdTunnelOpen, protocol.TunnelOpen{
		TunnelID: t.id, Host: host, Port: port,
	}, true); err != nil {
		pm.socksReply(client, 0x03)
		return
	}

	select {
	case reason := <-t.opened:
		if reason != "" {
			pm.socksReply(client, 0x05)
			return
		}
	case <-time.After(15 * time.Second):
		pm.socksReply(client, 0x04)
		return
	case <-srv.closed:
		pm.socksReply(client, 0x01)
		return
	case <-t.closed:
		return
	}

	if _, err := client.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0}); err != nil {
		return
	}
	t.markReady()
	_ = client.SetDeadline(time.Time{})

	buf := make([]byte, 32*1024)
	for {
		n, err := br.Read(buf)
		if n > 0 {
			if _, sErr := pm.hub.sendEphemeral(c, protocol.CmdTunnelData, protocol.TunnelData{
				TunnelID: t.id, Data: buf[:n],
			}, true); sErr != nil {
				return
			}
		}
		if err != nil {
			return
		}
	}
}

func (pm *ProxyManager) socksReply(client net.Conn, code byte) {
	_, _ = client.Write([]byte{5, code, 0, 1, 0, 0, 0, 0, 0, 0})
}

// handleForwardConn serves one client of a fixed TCP port forward. It asks the
// agent to dial the configured target, then relays bytes in both directions
// using the same tunnel protocol as the SOCKS5 path.
func (pm *ProxyManager) handleForwardConn(srv *proxyServer, client net.Conn) {
	defer client.Close()
	_ = client.SetDeadline(time.Now().Add(20 * time.Second))

	t := &tunnel{
		id:         ids.New(),
		agentID:    srv.agentID,
		customerID: srv.customerID,
		conn:       client,
		opened:     make(chan string, 1),
		ready:      make(chan struct{}),
		closed:     make(chan struct{}),
	}
	pm.mu.Lock()
	pm.tunnels[t.id] = t
	pm.mu.Unlock()
	defer pm.finishTunnel(t, true)

	c := pm.hub.connection(srv.agentID)
	if c == nil {
		return
	}
	if _, err := pm.hub.sendEphemeral(c, protocol.CmdTunnelOpen, protocol.TunnelOpen{
		TunnelID: t.id, Host: srv.remoteHost, Port: srv.remotePort,
	}, true); err != nil {
		return
	}
	select {
	case reason := <-t.opened:
		if reason != "" {
			return
		}
	case <-time.After(15 * time.Second):
		return
	case <-srv.closed:
		return
	case <-t.closed:
		return
	}
	t.markReady()
	_ = client.SetDeadline(time.Time{})

	buf := make([]byte, 32*1024)
	for {
		n, err := client.Read(buf)
		if n > 0 {
			if _, sErr := pm.hub.sendEphemeral(c, protocol.CmdTunnelData, protocol.TunnelData{
				TunnelID: t.id, Data: buf[:n],
			}, true); sErr != nil {
				return
			}
		}
		if err != nil {
			return
		}
	}
}

// HandleEvent routes tunnel lifecycle events coming from an agent.
func (pm *ProxyManager) HandleEvent(c *agentConn, ev *protocol.Event) {
	switch ev.Kind {
	case protocol.EvTunnelOpened:
		var d protocol.TunnelOpened
		if err := json.Unmarshal(ev.Data, &d); err != nil {
			return
		}
		t := pm.getTunnel(d.TunnelID)
		if t == nil || t.agentID != c.id {
			return
		}
		select {
		case t.opened <- d.Err:
		default:
		}
	case protocol.EvTunnelData:
		var d protocol.TunnelData
		if err := json.Unmarshal(ev.Data, &d); err != nil {
			return
		}
		t := pm.getTunnel(d.TunnelID)
		if t == nil || t.agentID != c.id {
			return
		}
		select {
		case <-t.ready:
		case <-t.closed:
			return
		case <-time.After(20 * time.Second):
			return
		}
		if _, err := t.conn.Write(d.Data); err != nil {
			pm.finishTunnel(t, true)
		}
	case protocol.EvTunnelClose:
		var d protocol.TunnelClose
		if err := json.Unmarshal(ev.Data, &d); err != nil {
			return
		}
		t := pm.getTunnel(d.TunnelID)
		if t == nil || t.agentID != c.id {
			return
		}
		pm.finishTunnel(t, false)
	}
}

func (pm *ProxyManager) finishTunnel(t *tunnel, notifyAgent bool) {
	t.closeOnce.Do(func() {
		t.markReady()
		close(t.closed)
		pm.mu.Lock()
		delete(pm.tunnels, t.id)
		pm.mu.Unlock()
		_ = t.conn.Close()
		if notifyAgent {
			if c := pm.hub.connection(t.agentID); c != nil {
				_, _ = pm.hub.sendEphemeral(c, protocol.CmdTunnelClose, protocol.TunnelClose{TunnelID: t.id}, true)
			}
		}
	})
}

// StartProxy allocates a reverse SOCKS5 listener for an online agent.
func (h *Hub) StartProxy(agentID, customerID string) (*ProxyInfo, error) {
	if !h.IsOnline(agentID) {
		return nil, ErrAgentOffline
	}
	return h.proxy.Start(agentID, customerID)
}

// StartForward allocates a fixed TCP port forward for an online agent.
func (h *Hub) StartForward(agentID, customerID, remoteHost string, remotePort, localPort int) (*ProxyInfo, error) {
	if !h.IsOnline(agentID) {
		return nil, ErrAgentOffline
	}
	return h.proxy.StartForward(agentID, customerID, remoteHost, remotePort, localPort)
}

// StopProxy closes an agent's reverse SOCKS5 listener.
func (h *Hub) StopProxy(agentID string) bool { return h.proxy.Stop(agentID) }

// ProxyStatus returns an agent's reverse SOCKS5 listener information.
func (h *Hub) ProxyStatus(agentID string) *ProxyInfo { return h.proxy.Status(agentID) }

func (pm *ProxyManager) finishTunnelsForAgent(agentID string) {
	pm.mu.Lock()
	var list []*tunnel
	for id, t := range pm.tunnels {
		if t.agentID == agentID {
			list = append(list, t)
			delete(pm.tunnels, id)
		}
	}
	pm.mu.Unlock()
	for _, t := range list {
		pm.finishTunnel(t, true)
	}
}
