package agent

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"aurora-c2/pkg/protocol"
)

// uploadTimeout bounds how long an upload may hold a temp file if the server
// times out or stops sending chunks without ending it.
const uploadTimeout = 5 * time.Minute

type uploadState struct {
	mu           sync.Mutex
	transferID   string
	file         *os.File
	tempPath     string
	destPath     string
	expectedSHA  string
	expectedSize int64
	writeErr     error
}

func (s *session) handleUploadBegin(raw json.RawMessage) *reply {
	args, err := decodeArgs[protocol.FileUploadBegin](raw)
	if err != nil {
		return nil
	}
	tid := strings.TrimSpace(args.TransferID)
	dest := strings.TrimSpace(args.Path)
	if tid == "" || dest == "" {
		return nil
	}
	s.uploadMu.Lock()
	_, exists := s.uploads[tid]
	s.uploadMu.Unlock()
	if exists {
		return nil
	}
	dir := filepath.Dir(dest)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil
	}
	tmp, err := os.CreateTemp(dir, ".aurora-upload-*")
	if err != nil {
		return nil
	}
	st := &uploadState{
		transferID:   tid,
		file:         tmp,
		tempPath:     tmp.Name(),
		destPath:     dest,
		expectedSHA:  args.SHA256,
		expectedSize: args.Size,
	}
	s.uploadMu.Lock()
	s.uploads[tid] = st
	s.uploadMu.Unlock()
	go s.expireUpload(tid, st)
	return nil
}

// expireUpload removes an upload that never received an end command.
func (s *session) expireUpload(tid string, st *uploadState) {
	timer := time.NewTimer(uploadTimeout)
	defer timer.Stop()
	select {
	case <-timer.C:
	case <-s.closed:
		return
	}
	s.uploadMu.Lock()
	if s.uploads[tid] != st {
		s.uploadMu.Unlock()
		return
	}
	delete(s.uploads, tid)
	s.uploadMu.Unlock()
	st.mu.Lock()
	if st.file != nil {
		_ = st.file.Close()
		st.file = nil
	}
	st.mu.Unlock()
	_ = os.Remove(st.tempPath)
}

func (s *session) handleUploadChunk(raw json.RawMessage) *reply {
	args, err := decodeArgs[protocol.FileUploadChunk](raw)
	if err != nil {
		return nil
	}
	if args.Seq < 0 || len(args.Data) > protocol.UploadChunkSize || len(args.Data) == 0 {
		return nil
	}
	s.uploadMu.Lock()
	st := s.uploads[args.TransferID]
	s.uploadMu.Unlock()
	if st == nil {
		return nil
	}
	offset := int64(args.Seq) * int64(protocol.UploadChunkSize)
	st.mu.Lock()
	if st.file != nil {
		if _, err := st.file.WriteAt(args.Data, offset); err != nil && st.writeErr == nil {
			st.writeErr = err
		}
	}
	st.mu.Unlock()
	return nil
}

func (s *session) handleUploadEnd(raw json.RawMessage) *reply {
	args, err := decodeArgs[protocol.FileUploadEnd](raw)
	if err != nil {
		return nil
	}
	s.uploadMu.Lock()
	st := s.uploads[args.TransferID]
	if st != nil {
		delete(s.uploads, args.TransferID)
	}
	s.uploadMu.Unlock()

	fail := func(format string, a ...any) *reply {
		r := errReply(format, a...)
		r.ID = args.TransferID
		if st != nil {
			if st.file != nil {
				_ = st.file.Close()
			}
			_ = os.Remove(st.tempPath)
		}
		return r
	}
	if st == nil {
		return fail("upload was not initialized or failed to start")
	}
	if st.writeErr != nil {
		return fail("write upload: %v", st.writeErr)
	}
	if err := st.file.Sync(); err != nil {
		return fail("sync upload: %v", err)
	}
	if err := st.file.Close(); err != nil {
		st.file = nil
		return fail("close upload: %v", err)
	}
	st.file = nil
	info, err := os.Stat(st.tempPath)
	if err != nil {
		return fail("stat upload: %v", err)
	}
	if info.Size() != st.expectedSize {
		return fail("upload size mismatch: got %d expected %d", info.Size(), st.expectedSize)
	}
	sum, err := sha256File(st.tempPath)
	if err != nil {
		return fail("hash upload: %v", err)
	}
	if st.expectedSHA != "" && !strings.EqualFold(sum, st.expectedSHA) {
		return fail("upload checksum mismatch")
	}
	if err := os.Rename(st.tempPath, st.destPath); err != nil {
		return fail("move upload into place: %v", err)
	}
	r := okReply("", map[string]any{"path": st.destPath, "size": info.Size(), "sha256": sum})
	r.ID = args.TransferID
	return r
}

func sha256File(path string) (string, error) {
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

func (s *session) cleanupUploads() {
	s.uploadMu.Lock()
	pending := make([]*uploadState, 0, len(s.uploads))
	for id, st := range s.uploads {
		pending = append(pending, st)
		delete(s.uploads, id)
	}
	s.uploadMu.Unlock()
	for _, st := range pending {
		st.mu.Lock()
		if st.file != nil {
			_ = st.file.Close()
			st.file = nil
		}
		st.mu.Unlock()
		_ = os.Remove(st.tempPath)
	}
}
