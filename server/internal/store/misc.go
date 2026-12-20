package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

// ---------------------------------------------------------------- events

func (s *Store) InsertEvent(ctx context.Context, agentID, kind string, data []byte) error {
	if len(data) == 0 {
		data = []byte("{}")
	}
	_, err := s.Pool.Exec(ctx, `INSERT INTO events (agent_id, kind, data) VALUES ($1, $2, $3)`, agentID, kind, data)
	return err
}

func (s *Store) ListEvents(ctx context.Context, agentID, kind string, limit int) ([]Event, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.Pool.Query(ctx, `SELECT id, agent_id, kind, data, created_at FROM events
		WHERE agent_id=$1 AND ($2 = '' OR kind=$2) ORDER BY id DESC LIMIT $3`, agentID, kind, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Event{}
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.ID, &e.AgentID, &e.Kind, &e.Data, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// ---------------------------------------------------------------- keylogs

type KeylogInput struct {
	VK     int
	Key    string
	Text   string
	Window string
	TS     int64
}

func (s *Store) InsertKeylogs(ctx context.Context, agentID string, keys []KeylogInput) error {
	if len(keys) == 0 {
		return nil
	}
	rows := make([][]any, 0, len(keys))
	for _, k := range keys {
		ts := k.TS
		if ts <= 0 {
			ts = nowMillis()
		}
		rows = append(rows, []any{agentID, k.VK, k.Key, k.Text, k.Window, millisToTime(ts)})
	}
	_, err := s.Pool.CopyFrom(ctx, pgx.Identifier{"keylogs"},
		[]string{"agent_id", "vk", "key", "text", "window_title", "ts"}, pgx.CopyFromRows(rows))
	return err
}

func (s *Store) ListKeylogs(ctx context.Context, agentID string, limit int) ([]Keylog, error) {
	if limit <= 0 || limit > 5000 {
		limit = 500
	}
	rows, err := s.Pool.Query(ctx, `SELECT id, agent_id, vk, key, text, window_title, ts FROM keylogs
		WHERE agent_id=$1 ORDER BY id DESC LIMIT $2`, agentID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Keylog{}
	for rows.Next() {
		var k Keylog
		if err := rows.Scan(&k.ID, &k.AgentID, &k.VK, &k.Key, &k.Text, &k.Window, &k.TS); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *Store) ClearKeylogs(ctx context.Context, agentID string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM keylogs WHERE agent_id=$1`, agentID)
	return err
}

// ---------------------------------------------------------------- artifacts

func (s *Store) CreateArtifact(ctx context.Context, a *Artifact) error {
	meta := a.Meta
	if len(meta) == 0 {
		meta = []byte("{}")
	}
	_, err := s.Pool.Exec(ctx, `INSERT INTO artifacts (id, agent_id, command_id, kind, name, path, size, sha256, mime, meta)
		VALUES ($1, $2, NULLIF($3,''), $4, $5, $6, $7, $8, $9, $10)`,
		a.ID, a.AgentID, a.CommandID, a.Kind, a.Name, a.Path, a.Size, a.SHA256, a.Mime, meta)
	return err
}

func (s *Store) GetArtifact(ctx context.Context, id, customerScope string) (*Artifact, error) {
	var a Artifact
	err := s.Pool.QueryRow(ctx, `SELECT ar.id, ar.agent_id, COALESCE(ar.command_id,''), ar.kind, ar.name, ar.path,
		ar.size, ar.sha256, ar.mime, ar.meta, ar.created_at
		FROM artifacts ar JOIN agents ag ON ag.id = ar.agent_id
		WHERE ar.id=$1 AND ($2 = '' OR ag.customer_id=$2)`, id, customerScope).
		Scan(&a.ID, &a.AgentID, &a.CommandID, &a.Kind, &a.Name, &a.Path, &a.Size, &a.SHA256, &a.Mime, &a.Meta, &a.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &a, err
}

func (s *Store) ListArtifacts(ctx context.Context, agentID, customerScope string, limit int) ([]Artifact, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.Pool.Query(ctx, `SELECT ar.id, ar.agent_id, COALESCE(ar.command_id,''), ar.kind, ar.name, ar.path,
		ar.size, ar.sha256, ar.mime, ar.meta, ar.created_at
		FROM artifacts ar JOIN agents ag ON ag.id = ar.agent_id
		WHERE ($1 = '' OR ar.agent_id = $1) AND ($2 = '' OR ag.customer_id = $2)
		ORDER BY ar.created_at DESC LIMIT $3`, agentID, customerScope, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Artifact{}
	for rows.Next() {
		var a Artifact
		if err := rows.Scan(&a.ID, &a.AgentID, &a.CommandID, &a.Kind, &a.Name, &a.Path, &a.Size, &a.SHA256, &a.Mime, &a.Meta, &a.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) DeleteArtifact(ctx context.Context, id string) (*Artifact, error) {
	a, err := s.GetArtifact(ctx, id, "")
	if err != nil {
		return nil, err
	}
	if _, err := s.Pool.Exec(ctx, `DELETE FROM artifacts WHERE id=$1`, id); err != nil {
		return nil, err
	}
	return a, nil
}

// ---------------------------------------------------------------- builds

func (s *Store) CreateBuild(ctx context.Context, b *Build) error {
	opts := b.Options
	if len(opts) == 0 {
		opts = []byte("{}")
	}
	_, err := s.Pool.Exec(ctx, `INSERT INTO builds (id, name, license_id, customer_id, server_url, options, path, size, sha256, created_by)
		VALUES ($1, $2, $3, NULLIF($4,''), $5, $6, $7, $8, $9, NULLIF($10,''))`,
		b.ID, b.Name, b.LicenseID, b.CustomerID, b.ServerURL, opts, b.Path, b.Size, b.SHA256, b.CreatedBy)
	return err
}

func (s *Store) ListBuilds(ctx context.Context, customerScope string, limit int) ([]Build, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.Pool.Query(ctx, `SELECT id, name, license_id, COALESCE(customer_id,''), server_url, options, path,
		size, sha256, COALESCE(created_by,''), created_at FROM builds
		WHERE ($1 = '' OR customer_id = $1) ORDER BY created_at DESC LIMIT $2`, customerScope, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Build{}
	for rows.Next() {
		var b Build
		if err := rows.Scan(&b.ID, &b.Name, &b.LicenseID, &b.CustomerID, &b.ServerURL, &b.Options, &b.Path,
			&b.Size, &b.SHA256, &b.CreatedBy, &b.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (s *Store) ListBuildsByLicense(ctx context.Context, licenseID string) ([]Build, error) {
	rows, err := s.Pool.Query(ctx, `SELECT id, name, license_id, COALESCE(customer_id,''), server_url, options, path,
		size, sha256, COALESCE(created_by,''), created_at FROM builds
		WHERE license_id=$1 ORDER BY created_at DESC`, licenseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Build{}
	for rows.Next() {
		var b Build
		if err := rows.Scan(&b.ID, &b.Name, &b.LicenseID, &b.CustomerID, &b.ServerURL, &b.Options, &b.Path,
			&b.Size, &b.SHA256, &b.CreatedBy, &b.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (s *Store) GetBuild(ctx context.Context, id, customerScope string) (*Build, error) {
	var b Build
	err := s.Pool.QueryRow(ctx, `SELECT id, name, license_id, COALESCE(customer_id,''), server_url, options, path,
		size, sha256, COALESCE(created_by,''), created_at FROM builds
		WHERE id=$1 AND ($2 = '' OR customer_id = $2)`, id, customerScope).
		Scan(&b.ID, &b.Name, &b.LicenseID, &b.CustomerID, &b.ServerURL, &b.Options, &b.Path, &b.Size, &b.SHA256, &b.CreatedBy, &b.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &b, err
}

// ---------------------------------------------------------------- audit

type AuditInput struct {
	ActorID    string
	ActorEmail string
	Action     string
	Target     string
	Details    any
	IP         string
}

func (s *Store) InsertAudit(ctx context.Context, a AuditInput) error {
	details := []byte("{}")
	if a.Details != nil {
		if b, err := json.Marshal(a.Details); err == nil {
			details = b
		}
	}
	_, err := s.Pool.Exec(ctx, `INSERT INTO audit_logs (actor_id, actor_email, action, target, details, ip)
		VALUES (NULLIF($1,''), $2, $3, $4, $5, $6)`, a.ActorID, a.ActorEmail, a.Action, a.Target, details, a.IP)
	return err
}

func (s *Store) ListAudit(ctx context.Context, limit int) ([]AuditLog, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	rows, err := s.Pool.Query(ctx, `SELECT id, COALESCE(actor_id,''), actor_email, action, target, details, ip, created_at
		FROM audit_logs ORDER BY id DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditLog{}
	for rows.Next() {
		var a AuditLog
		if err := rows.Scan(&a.ID, &a.ActorID, &a.ActorEmail, &a.Action, &a.Target, &a.Details, &a.IP, &a.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ---------------------------------------------------------------- stats

type Stats struct {
	AgentsTotal    int     `json:"agentsTotal"`
	AgentsOnline   int     `json:"agentsOnline"`
	Commands24h    int     `json:"commands24h"`
	LicensesActive int     `json:"licensesActive"`
	Customers      int     `json:"customers"`
	Artifacts      int     `json:"artifacts"`
	RecentAgents   []Agent `json:"recentAgents"`
}

func (s *Store) Stats(ctx context.Context, customerScope string) (*Stats, error) {
	st := &Stats{RecentAgents: []Agent{}}
	if err := s.Pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE online)
		FROM agents WHERE ($1='' OR customer_id=$1)`, customerScope).Scan(&st.AgentsTotal, &st.AgentsOnline); err != nil {
		return nil, err
	}
	if err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM commands c JOIN agents a ON a.id=c.agent_id
		WHERE c.created_at > now() - interval '24 hours' AND ($1='' OR a.customer_id=$1)`, customerScope).Scan(&st.Commands24h); err != nil {
		return nil, err
	}
	if err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM licenses
		WHERE status='active' AND ($1='' OR customer_id=$1)`, customerScope).Scan(&st.LicensesActive); err != nil {
		return nil, err
	}
	if customerScope == "" {
		if err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM customers`).Scan(&st.Customers); err != nil {
			return nil, err
		}
	}
	if err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM artifacts ar JOIN agents a ON a.id=ar.agent_id
		WHERE ($1='' OR a.customer_id=$1)`, customerScope).Scan(&st.Artifacts); err != nil {
		return nil, err
	}
	rows, err := s.Pool.Query(ctx, `SELECT `+agentCols+` `+agentFrom+`
		WHERE ($1='' OR a.customer_id=$1) ORDER BY a.last_seen DESC LIMIT 6`, customerScope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		a, err := scanAgent(rows)
		if err != nil {
			return nil, err
		}
		st.RecentAgents = append(st.RecentAgents, *a)
	}
	return st, rows.Err()
}
