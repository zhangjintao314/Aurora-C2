package hub

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"

	"aurora-c2/pkg/protocol"
	"aurora-c2/server/internal/store"
)

const maxTransferSize = 1 << 30 // 1 GiB per artifact

var transferIDPattern = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

type transferState struct {
	agentID string
	file    *os.File
	path    string
	size    int64
	mu      sync.Mutex
}

// TransferManager assembles chunked agent uploads into artifacts on disk.
type TransferManager struct {
	hub    *Hub
	mu     sync.Mutex
	states map[string]*transferState
}

func newTransferManager(h *Hub) *TransferManager {
	return &TransferManager{hub: h, states: map[string]*transferState{}}
}

func (tm *TransferManager) Handle(c *agentConn, ev *protocol.Event) {
	switch ev.Kind {
	case protocol.EvTransferChunk:
		var ch protocol.TransferChunk
		if err := json.Unmarshal(ev.Data, &ch); err != nil {
			return
		}
		if !transferIDPattern.MatchString(ch.TransferID) {
			return
		}
		st, err := tm.stateOrCreate(c, ch.TransferID)
		if err != nil {
			tm.hub.log.Warn("artifact transfer rejected", "agent", c.id, "transfer", ch.TransferID, "err", err)
			return
		}
		st.mu.Lock()
		defer st.mu.Unlock()
		if st.size+int64(len(ch.Data)) > maxTransferSize {
			tm.abort(c, ch.TransferID, st, "artifact exceeds size limit")
			return
		}
		n, err := st.file.Write(ch.Data)
		if err != nil {
			tm.hub.log.Warn("write artifact chunk failed", "transfer", ch.TransferID, "err", err)
			tm.abort(c, ch.TransferID, st, "server write failed")
			return
		}
		st.size += int64(n)
	case protocol.EvTransferComplete:
		var tc protocol.TransferComplete
		if err := json.Unmarshal(ev.Data, &tc); err != nil {
			return
		}
		if !transferIDPattern.MatchString(tc.TransferID) {
			return
		}
		tm.complete(c, &tc)
	}
}

// verifyCommand ensures the transfer ID refers to a command issued to this
// agent that is allowed to produce an artifact.
func (tm *TransferManager) verifyCommand(c *agentConn, transferID string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd, err := tm.hub.store.GetCommand(ctx, transferID)
	if err != nil {
		return err
	}
	if cmd.AgentID != c.id {
		return errors.New("transfer command belongs to another agent")
	}
	switch cmd.Type {
	case protocol.CmdFileDownload, protocol.CmdScreenCapture, protocol.CmdAudioRecord, protocol.CmdWebcamCapture:
		return nil
	default:
		return errors.New("command type does not produce an artifact")
	}
}

func (tm *TransferManager) stateOrCreate(c *agentConn, transferID string) (*transferState, error) {
	tm.mu.Lock()
	if st, ok := tm.states[transferID]; ok {
		tm.mu.Unlock()
		if st.agentID != c.id {
			return nil, errors.New("transfer owned by another agent")
		}
		return st, nil
	}
	tm.mu.Unlock()
	if err := tm.verifyCommand(c, transferID); err != nil {
		return nil, err
	}
	path := filepath.Join(tm.hub.dataDir, "tmp", transferID+".part")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	st := &transferState{agentID: c.id, file: f, path: path}
	tm.mu.Lock()
	// Another goroutine may have created it while we were verifying.
	if existing, ok := tm.states[transferID]; ok {
		tm.mu.Unlock()
		_ = f.Close()
		_ = os.Remove(path)
		if existing.agentID != c.id {
			return nil, errors.New("transfer owned by another agent")
		}
		return existing, nil
	}
	tm.states[transferID] = st
	tm.mu.Unlock()
	return st, nil
}

func (tm *TransferManager) takeState(c *agentConn, transferID string) *transferState {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	st := tm.states[transferID]
	if st == nil {
		return nil
	}
	if st.agentID != c.id {
		return nil
	}
	delete(tm.states, transferID)
	return st
}

func (tm *TransferManager) abort(c *agentConn, transferID string, st *transferState, reason string) {
	tm.mu.Lock()
	if tm.states[transferID] == st {
		delete(tm.states, transferID)
	}
	tm.mu.Unlock()
	if st != nil {
		_ = st.file.Close()
		_ = os.Remove(st.path)
	}
	tm.hub.Broadcast(c.customerID, map[string]any{"type": "notice", "agentId": c.id, "message": "artifact transfer failed: " + reason})
}

func (tm *TransferManager) complete(c *agentConn, tc *protocol.TransferComplete) {
	st := tm.takeState(c, tc.TransferID)
	if st == nil {
		if err := tm.verifyCommand(c, tc.TransferID); err != nil {
			tm.hub.log.Warn("unexpected artifact completion", "agent", c.id, "transfer", tc.TransferID, "err", err)
			return
		}
		path := filepath.Join(tm.hub.dataDir, "tmp", tc.TransferID+".part")
		f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			tm.hub.log.Warn("create empty artifact failed", "err", err)
			return
		}
		st = &transferState{agentID: c.id, file: f, path: path}
	}
	if tc.Err != "" {
		tm.abort(c, tc.TransferID, st, tc.Err)
		return
	}
	st.mu.Lock()
	size := st.size
	err := st.file.Close()
	st.mu.Unlock()
	if err != nil {
		tm.abort(c, tc.TransferID, st, "close failed")
		return
	}
	if tc.Size >= 0 && tc.Size != size && size != 0 {
		tm.abort(c, tc.TransferID, st, "size mismatch")
		return
	}
	sum, err := fileSHA256(st.path)
	if err != nil {
		tm.abort(c, tc.TransferID, st, "hash failed")
		return
	}
	if tc.SHA256 != "" && !strings.EqualFold(tc.SHA256, sum) {
		tm.abort(c, tc.TransferID, st, "checksum mismatch")
		return
	}
	name := sanitizeFilename(tc.Name)
	kind := tc.Kind
	if kind == "" {
		kind = "file"
	}
	if len(kind) > 40 {
		kind = kind[:40]
	}
	mimeType := sanitizeMime(tc.Mime)
	dir := filepath.Join(tm.hub.dataDir, "artifacts", c.id)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		tm.abort(c, tc.TransferID, st, "storage failure")
		return
	}
	dest := filepath.Join(dir, tc.TransferID+"-"+name)
	if err := os.Rename(st.path, dest); err != nil {
		tm.abort(c, tc.TransferID, st, "store failed")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	artifact := &store.Artifact{
		ID:        tc.TransferID,
		AgentID:   c.id,
		CommandID: tc.TransferID,
		Kind:      kind,
		Name:      name,
		Path:      dest,
		Size:      size,
		SHA256:    sum,
		Mime:      mimeType,
		Meta:      json.RawMessage("{}"),
		CreatedAt: time.Now(),
	}
	if err := tm.hub.store.CreateArtifact(ctx, artifact); err != nil {
		_ = os.Remove(dest)
		tm.hub.log.Warn("save artifact record failed", "transfer", tc.TransferID, "err", err)
		tm.hub.Broadcast(c.customerID, map[string]any{"type": "notice", "agentId": c.id, "message": "artifact could not be stored"})
		return
	}
	tm.hub.Broadcast(c.customerID, map[string]any{"type": "artifact", "agentId": c.id, "artifact": artifact})
}

// CleanupAgent aborts and removes partial transfers belonging to a
// disconnected agent. Completed artifacts are unaffected.
func (tm *TransferManager) CleanupAgent(agentID string) {
	tm.mu.Lock()
	var states []*transferState
	for id, st := range tm.states {
		if st.agentID == agentID {
			states = append(states, st)
			delete(tm.states, id)
		}
	}
	tm.mu.Unlock()
	for _, st := range states {
		st.mu.Lock()
		_ = st.file.Close()
		st.mu.Unlock()
		_ = os.Remove(st.path)
	}
}

func sanitizeMime(m string) string {
	if m == "" || len(m) > 120 {
		return "application/octet-stream"
	}
	for _, r := range m {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || strings.ContainsRune("/+-.;=", r) {
			continue
		}
		return "application/octet-stream"
	}
	return m
}

func sanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = filepath.Base(name)
	name = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 || r == '/' || r == '\\' {
			return -1
		}
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, name)
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." {
		name = "artifact.bin"
	}
	if len(name) > 180 {
		name = name[:180]
	}
	return name
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
