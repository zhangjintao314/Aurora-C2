package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"aurora-c2/pkg/protocol"
)

const agentCols = `a.id, a.license_id, COALESCE(l.name,''), COALESCE(a.customer_id,''), COALESCE(c.name,''),
	a.name, a.hostname, a.username, a.os, a.arch, a.version, a.pid, a.ip,
	a.capabilities, a.info, a.online, a.first_seen, a.last_seen`

func scanAgent(row interface{ Scan(...any) error }) (*Agent, error) {
	var a Agent
	var caps []byte
	var info json.RawMessage
	err := row.Scan(&a.ID, &a.LicenseID, &a.LicenseName, &a.CustomerID, &a.CustomerName,
		&a.Name, &a.Hostname, &a.Username, &a.OS, &a.Arch, &a.Version, &a.PID, &a.IP,
		&caps, &info, &a.Online, &a.FirstSeen, &a.LastSeen)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	a.Capabilities = []string{}
	if len(caps) > 0 {
		_ = json.Unmarshal(caps, &a.Capabilities)
	}
	a.Info = info
	return &a, nil
}

const agentFrom = `FROM agents a LEFT JOIN licenses l ON l.id = a.license_id LEFT JOIN customers c ON c.id = a.customer_id`

// BindAgent authenticates an agent enrollment key and registers/refreshes the
// agent row. It enforces license status, expiry and the per-license agent cap
// inside a transaction.
func (s *Store) BindAgent(ctx context.Context, h protocol.Hello, ip string) (*Agent, *License, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var lic License
	err = tx.QueryRow(ctx, `SELECT id, COALESCE(customer_id,''), key, name, status, max_agents, expires_at, notes,
		COALESCE(created_by,''), created_at, revoked_at
		FROM licenses WHERE key=$1 FOR UPDATE`, h.LicenseKey).
		Scan(&lic.ID, &lic.CustomerID, &lic.Key, &lic.Name, &lic.Status, &lic.MaxAgents, &lic.ExpiresAt,
			&lic.Notes, &lic.CreatedBy, &lic.CreatedAt, &lic.RevokedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, err
	}
	if lic.Status == "revoked" {
		return nil, nil, ErrLicenseRevoked
	}
	if lic.ExpiresAt != nil && time.Now().After(*lic.ExpiresAt) {
		return nil, nil, ErrLicenseExpired
	}

	caps, err := json.Marshal(h.Capabilities)
	if err != nil {
		return nil, nil, err
	}
	if h.Name == "" {
		h.Name = h.Hostname
	}

	var existingLicense string
	err = tx.QueryRow(ctx, `SELECT license_id FROM agents WHERE id=$1`, h.AgentID).Scan(&existingLicense)
	switch {
	case err == nil:
		if existingLicense != lic.ID {
			return nil, nil, ErrAgentBound
		}
		_, err = tx.Exec(ctx, `UPDATE agents SET name=$2, hostname=$3, username=$4, os=$5, arch=$6, version=$7,
			pid=$8, ip=$9, capabilities=$10, online=true, last_seen=now() WHERE id=$1`,
			h.AgentID, h.Name, h.Hostname, h.Username, h.OS, h.Arch, h.Version, h.PID, ip, caps)
		if err != nil {
			return nil, nil, err
		}
	case errors.Is(err, pgx.ErrNoRows):
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM agents WHERE license_id=$1`, lic.ID).Scan(&count); err != nil {
			return nil, nil, err
		}
		if count >= lic.MaxAgents {
			return nil, nil, ErrAgentLimit
		}
		_, err = tx.Exec(ctx, `INSERT INTO agents (id, license_id, customer_id, name, hostname, username, os, arch,
			version, pid, ip, capabilities, online, first_seen, last_seen)
			VALUES ($1, $2, NULLIF($3,''), $4, $5, $6, $7, $8, $9, $10, $11, $12, true, now(), now())`,
			h.AgentID, lic.ID, lic.CustomerID, h.Name, h.Hostname, h.Username, h.OS, h.Arch,
			h.Version, h.PID, ip, caps)
		if err != nil {
			return nil, nil, err
		}
	default:
		return nil, nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, nil, err
	}
	agent, err := s.GetAgent(ctx, h.AgentID)
	if err != nil {
		return nil, nil, err
	}
	return agent, &lic, nil
}

func (s *Store) GetAgent(ctx context.Context, id string) (*Agent, error) {
	return scanAgent(s.Pool.QueryRow(ctx, `SELECT `+agentCols+` `+agentFrom+` WHERE a.id=$1`, id))
}

type AgentFilter struct {
	CustomerScope string
	Status        string // "", "online", "offline"
	Search        string
	LicenseID     string
	Limit         int
	Offset        int
}

func (s *Store) ListAgents(ctx context.Context, f AgentFilter) ([]Agent, int, error) {
	if f.Limit <= 0 || f.Limit > 500 {
		f.Limit = 100
	}
	if f.Offset < 0 {
		f.Offset = 0
	}
	where := ` WHERE ($1 = '' OR a.customer_id = $1)
		AND ($2 = '' OR (CASE WHEN $2 = 'online' THEN a.online ELSE NOT a.online END))
		AND ($3 = '' OR a.license_id = $3)
		AND ($4 = '' OR a.hostname ILIKE '%' || $4 || '%' OR a.username ILIKE '%' || $4 || '%'
			OR a.name ILIKE '%' || $4 || '%' OR a.ip ILIKE '%' || $4 || '%' OR a.id ILIKE '%' || $4 || '%')`
	args := []any{f.CustomerScope, f.Status, f.LicenseID, f.Search}

	var total int
	if err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM agents a`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.Pool.Query(ctx, `SELECT `+agentCols+` `+agentFrom+` `+where+
		` ORDER BY a.online DESC, a.last_seen DESC LIMIT $5 OFFSET $6`,
		append(args, f.Limit, f.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []Agent{}
	for rows.Next() {
		a, err := scanAgent(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *a)
	}
	return out, total, rows.Err()
}

func (s *Store) SetAgentOnline(ctx context.Context, id, ip string, info []byte) error {
	if len(info) == 0 {
		info = []byte("{}")
	}
	_, err := s.Pool.Exec(ctx, `UPDATE agents SET online=true, ip=COALESCE(NULLIF($2,''), ip), info=$3, last_seen=now() WHERE id=$1`, id, ip, info)
	return err
}

func (s *Store) SetAgentOffline(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE agents SET online=false, last_seen=now() WHERE id=$1`, id)
	return err
}

func (s *Store) TouchAgent(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE agents SET last_seen=now(), online=true WHERE id=$1`, id)
	return err
}

func (s *Store) DeleteAgent(ctx context.Context, id string) error {
	tag, err := s.Pool.Exec(ctx, `DELETE FROM agents WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) GetAgentScopeCategory(ctx context.Context, id string) (string, error) {
	var cid string
	err := s.Pool.QueryRow(ctx, `SELECT COALESCE(customer_id,'') FROM agents WHERE id=$1`, id).Scan(&cid)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return cid, err
}
