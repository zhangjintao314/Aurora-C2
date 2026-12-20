package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const licenseCols = `l.id, COALESCE(l.customer_id,''), l.key, l.name, l.status, l.max_agents, l.expires_at,
	l.notes, COALESCE(l.created_by,''), l.created_at, l.revoked_at,
	(SELECT count(*) FROM agents a WHERE a.license_id = l.id),
	COALESCE(c.name, '')`

func (s *Store) scanLicense(row interface{ Scan(...any) error }) (*License, error) {
	var l License
	err := row.Scan(&l.ID, &l.CustomerID, &l.Key, &l.Name, &l.Status, &l.MaxAgents, &l.ExpiresAt,
		&l.Notes, &l.CreatedBy, &l.CreatedAt, &l.RevokedAt, &l.BoundAgents, &l.CustomerName)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &l, nil
}

func (s *Store) CreateLicense(ctx context.Context, l *License) error {
	_, err := s.Pool.Exec(ctx, `INSERT INTO licenses (id, customer_id, key, name, status, max_agents, expires_at, notes, created_by)
		VALUES ($1, NULLIF($2,''), $3, $4, 'active', $5, $6, $7, NULLIF($8,''))`,
		l.ID, l.CustomerID, l.Key, l.Name, l.MaxAgents, l.ExpiresAt, l.Notes, l.CreatedBy)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return ErrConflict
		}
	}
	return err
}

func (s *Store) ListLicenses(ctx context.Context, customerScope string) ([]License, error) {
	rows, err := s.Pool.Query(ctx, `SELECT `+licenseCols+` FROM licenses l
		LEFT JOIN customers c ON c.id = l.customer_id
		WHERE ($1 = '' OR l.customer_id = $1)
		ORDER BY l.created_at DESC`, customerScope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []License{}
	for rows.Next() {
		l, err := s.scanLicense(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *l)
	}
	return out, rows.Err()
}

func (s *Store) GetLicense(ctx context.Context, id string) (*License, error) {
	return s.scanLicense(s.Pool.QueryRow(ctx, `SELECT `+licenseCols+` FROM licenses l
		LEFT JOIN customers c ON c.id = l.customer_id WHERE l.id=$1`, id))
}

func (s *Store) GetLicenseByKey(ctx context.Context, key string) (*License, error) {
	return s.scanLicense(s.Pool.QueryRow(ctx, `SELECT `+licenseCols+` FROM licenses l
		LEFT JOIN customers c ON c.id = l.customer_id WHERE l.key=$1`, key))
}

func (s *Store) UpdateLicense(ctx context.Context, l *License) error {
	tag, err := s.Pool.Exec(ctx, `UPDATE licenses SET name=$2, max_agents=$3, expires_at=$4, notes=$5, customer_id=NULLIF($6,'') WHERE id=$1`,
		l.ID, l.Name, l.MaxAgents, l.ExpiresAt, l.Notes, l.CustomerID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) SetLicenseStatus(ctx context.Context, id, status string) error {
	var revokedAt *time.Time
	if status == "revoked" {
		now := time.Now()
		revokedAt = &now
	}
	tag, err := s.Pool.Exec(ctx, `UPDATE licenses SET status=$2, revoked_at=$3 WHERE id=$1`, id, status, revokedAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteLicense(ctx context.Context, id string) error {
	var bound int
	if err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM agents WHERE license_id=$1`, id).Scan(&bound); err != nil {
		return err
	}
	if bound > 0 {
		return ErrConflict
	}
	tag, err := s.Pool.Exec(ctx, `DELETE FROM licenses WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ListAgentIDsByLicense(ctx context.Context, licenseID string) ([]string, error) {
	rows, err := s.Pool.Query(ctx, `SELECT id FROM agents WHERE license_id=$1`, licenseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
