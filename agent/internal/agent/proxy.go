package agent

import (
	"encoding/json"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"aurora-c2/pkg/protocol"
)

type tunnelState struct {
	id        string
	conn      net.Conn
	writeCh   chan []byte
	closed    chan struct{}
	closeOnce sync.Once
}

func (s *session) getTunnel(id string) *tunnelState {
	s.tunnelMu.Lock()
	defer s.tunnelMu.Unlock()
	return s.tunnels[id]
}

func (s *session) handleTunnelOpen(raw json.RawMessage) *reply {
	args, err := decodeArgs[protocol.TunnelOpen](raw)
	if err != nil {
		return nil
	}
	tid := strings.TrimSpace(args.TunnelID)
	host := strings.TrimSpace(args.Host)
	if tid == "" || host == "" || args.Port <= 0 || args.Port > 65535 {
		s.emit(protocol.EvTunnelOpened, protocol.TunnelOpened{TunnelID: tid, Err: "invalid tunnel request"})
		return nil
	}
	if existing := s.getTunnel(tid); existing != nil {
		s.emit(protocol.EvTunnelOpened, protocol.TunnelOpened{TunnelID: tid, Err: "tunnel already exists"})
		return nil
	}
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(args.Port)), 10*time.Second)
	if err != nil {
		s.emit(protocol.EvTunnelOpened, protocol.TunnelOpened{TunnelID: tid, Err: err.Error()})
		return nil
	}
	t := &tunnelState{
		id:      tid,
		conn:    conn,
		writeCh: make(chan []byte, 256),
		closed:  make(chan struct{}),
	}
	s.tunnelMu.Lock()
	s.tunnels[tid] = t
	s.tunnelMu.Unlock()
	s.emit(protocol.EvTunnelOpened, protocol.TunnelOpened{TunnelID: tid})
	go s.tunnelWriter(t)
	go s.tunnelReader(t)
	return nil
}

func (s *session) handleTunnelData(raw json.RawMessage) *reply {
	args, err := decodeArgs[protocol.TunnelData](raw)
	if err != nil {
		return nil
	}
	t := s.getTunnel(args.TunnelID)
	if t == nil {
		return nil
	}
	select {
	case t.writeCh <- args.Data:
	case <-t.closed:
	default:
		s.closeTunnel(t, true)
	}
	return nil
}

func (s *session) handleTunnelClose(raw json.RawMessage) *reply {
	args, err := decodeArgs[protocol.TunnelClose](raw)
	if err != nil {
		return nil
	}
	if t := s.getTunnel(args.TunnelID); t != nil {
		s.closeTunnel(t, false)
	}
	return nil
}

func (s *session) tunnelWriter(t *tunnelState) {
	for {
		select {
		case <-t.closed:
			return
		case data := <-t.writeCh:
			_ = t.conn.SetWriteDeadline(time.Now().Add(30 * time.Second))
			if _, err := t.conn.Write(data); err != nil {
				s.closeTunnel(t, true)
				return
			}
		}
	}
}

func (s *session) tunnelReader(t *tunnelState) {
	buf := make([]byte, 32*1024)
	for {
		n, err := t.conn.Read(buf)
		if n > 0 {
			chunk := make([]byte, n)
			copy(chunk, buf[:n])
			s.emit(protocol.EvTunnelData, protocol.TunnelData{TunnelID: t.id, Data: chunk})
		}
		if err != nil {
			s.closeTunnel(t, true)
			return
		}
	}
}

func (s *session) closeTunnel(t *tunnelState, notify bool) {
	t.closeOnce.Do(func() {
		close(t.closed)
		s.tunnelMu.Lock()
		if s.tunnels[t.id] == t {
			delete(s.tunnels, t.id)
		}
		s.tunnelMu.Unlock()
		_ = t.conn.Close()
		if notify {
			s.emit(protocol.EvTunnelClose, protocol.TunnelClose{TunnelID: t.id})
		}
	})
}

func (s *session) closeAllTunnels() {
	s.tunnelMu.Lock()
	tunnels := make([]*tunnelState, 0, len(s.tunnels))
	for id, t := range s.tunnels {
		tunnels = append(tunnels, t)
		delete(s.tunnels, id)
	}
	s.tunnelMu.Unlock()
	for _, t := range tunnels {
		s.closeTunnel(t, false)
	}
}
