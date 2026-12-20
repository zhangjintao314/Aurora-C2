// Package store is the PostgreSQL persistence layer for Aurora C2.
package store

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// Store wraps the PostgreSQL connection pool.
type Store struct {
	Pool *pgxpool.Pool
}

// Open connects to PostgreSQL and applies pending migrations.
func Open(ctx context.Context, dsn string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse database dsn: %w", err)
	}
	cfg.MaxConns = 16
	cfg.MinConns = 2
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect database: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	s := &Store{Pool: pool}
	if err := s.migrate(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return s, nil
}

// Close releases the pool.
func (s *Store) Close() { s.Pool.Close() }

func (s *Store) migrate(ctx context.Context) error {
	if _, err := s.Pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`); err != nil {
		return fmt.Errorf("create schema_migrations: %w", err)
	}
	entries, err := fs.ReadDir(migrationsFS, "migrations")
	if err != nil {
		return fmt.Errorf("read migrations: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".sql") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, name := range names {
		var exists bool
		if err := s.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version=$1)`, name).Scan(&exists); err != nil {
			return fmt.Errorf("check migration %s: %w", name, err)
		}
		if exists {
			continue
		}
		sqlBytes, err := fs.ReadFile(migrationsFS, "migrations/"+name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sqlBytes)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("apply migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (version) VALUES ($1)`, name); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("record migration %s: %w", name, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit migration %s: %w", name, err)
		}
	}
	return nil
}

// ---------------------------------------------------------------- models

type Customer struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Notes     string    `json:"notes"`
	CreatedAt time.Time `json:"createdAt"`
}

type User struct {
	ID           string     `json:"id"`
	CustomerID   string     `json:"customerId,omitempty"`
	Email        string     `json:"email"`
	PasswordHash string     `json:"-"`
	Role         string     `json:"role"`
	Disabled     bool       `json:"disabled"`
	CreatedAt    time.Time  `json:"createdAt"`
	LastLoginAt  *time.Time `json:"lastLoginAt,omitempty"`
}

type License struct {
	ID          string     `json:"id"`
	CustomerID  string     `json:"customerId,omitempty"`
	Key         string     `json:"key,omitempty"`
	Name        string     `json:"name"`
	Status      string     `json:"status"`
	MaxAgents   int        `json:"maxAgents"`
	ExpiresAt   *time.Time `json:"expiresAt,omitempty"`
	Notes       string     `json:"notes"`
	CreatedBy   string     `json:"createdBy,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	RevokedAt   *time.Time `json:"revokedAt,omitempty"`
	BoundAgents int        `json:"boundAgents"`
	CustomerName string    `json:"customerName,omitempty"`
}

type Agent struct {
	ID           string          `json:"id"`
	LicenseID    string          `json:"licenseId"`
	LicenseName  string          `json:"licenseName,omitempty"`
	CustomerID   string          `json:"customerId,omitempty"`
	CustomerName string          `json:"customerName,omitempty"`
	Name         string          `json:"name"`
	Hostname     string          `json:"hostname"`
	Username     string          `json:"username"`
	OS           string          `json:"os"`
	Arch         string          `json:"arch"`
	Version      string          `json:"version"`
	PID          int             `json:"pid"`
	IP           string          `json:"ip"`
	Capabilities []string        `json:"capabilities"`
	Info         json.RawMessage `json:"info"`
	Online       bool            `json:"online"`
	FirstSeen    time.Time       `json:"firstSeen"`
	LastSeen     time.Time       `json:"lastSeen"`
}

type Command struct {
	ID            string     `json:"id"`
	AgentID       string     `json:"agentId"`
	OperatorID    string     `json:"operatorId,omitempty"`
	OperatorEmail string     `json:"operatorEmail,omitempty"`
	Type          string     `json:"type"`
	Args          json.RawMessage `json:"args"`
	Status        string     `json:"status"`
	Output        string     `json:"output"`
	Error         string     `json:"error"`
	Result        json.RawMessage `json:"result,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
	SentAt        *time.Time `json:"sentAt,omitempty"`
	CompletedAt   *time.Time `json:"completedAt,omitempty"`
}

type Event struct {
	ID        int64     `json:"id"`
	AgentID   string    `json:"agentId"`
	Kind      string    `json:"kind"`
	Data      json.RawMessage `json:"data"`
	CreatedAt time.Time `json:"createdAt"`
}

type Keylog struct {
	ID      int64     `json:"id"`
	AgentID string    `json:"agentId"`
	VK      int       `json:"vk"`
	Key     string    `json:"key"`
	Text    string    `json:"text"`
	Window  string    `json:"window"`
	TS      time.Time `json:"ts"`
}

type Artifact struct {
	ID        string    `json:"id"`
	AgentID   string    `json:"agentId"`
	CommandID string    `json:"commandId,omitempty"`
	Kind      string    `json:"kind"`
	Name      string    `json:"name"`
	Path      string    `json:"-"`
	Size      int64     `json:"size"`
	SHA256    string    `json:"sha256"`
	Mime      string    `json:"mime"`
	Meta      json.RawMessage `json:"meta,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

type Build struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	LicenseID  string    `json:"licenseId"`
	CustomerID string    `json:"customerId,omitempty"`
	ServerURL  string    `json:"serverUrl"`
	Options    json.RawMessage `json:"options"`
	Path       string    `json:"-"`
	Size       int64     `json:"size"`
	SHA256     string    `json:"sha256"`
	CreatedBy  string    `json:"createdBy,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
}

type AuditLog struct {
	ID         int64     `json:"id"`
	ActorID    string    `json:"actorId,omitempty"`
	ActorEmail string    `json:"actorEmail"`
	Action     string    `json:"action"`
	Target     string    `json:"target"`
	Details    json.RawMessage `json:"details"`
	IP         string    `json:"ip"`
	CreatedAt  time.Time `json:"createdAt"`
}

// Sentinel errors returned by the persistence layer.
var (
	ErrNotFound      = errors.New("not found")
	ErrConflict      = errors.New("conflict")
	ErrLicenseRevoked = errors.New("license revoked")
	ErrLicenseExpired = errors.New("license expired")
	ErrAgentLimit     = errors.New("agent limit reached")
	ErrAgentBound     = errors.New("agent bound to another license")
)
