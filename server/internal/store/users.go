package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// ---------------------------------------------------------------- customers

func (s *Store) CreateCustomer(ctx context.Context, c *Customer) error {
	_, err := s.Pool.Exec(ctx, `INSERT INTO customers (id, name, notes) VALUES ($1, $2, $3)`,
		c.ID, c.Name, c.Notes)
	return err
}

func (s *Store) GetCustomer(ctx context.Context, id string) (*Customer, error) {
	var c Customer
	err := s.Pool.QueryRow(ctx, `SELECT id, name, notes, created_at FROM customers WHERE id=$1`, id).
		Scan(&c.ID, &c.Name, &c.Notes, &c.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &c, err
}

func (s *Store) ListCustomers(ctx context.Context) ([]Customer, error) {
	rows, err := s.Pool.Query(ctx, `SELECT id, name, notes, created_at FROM customers ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Customer{}
	for rows.Next() {
		var c Customer
		if err := rows.Scan(&c.ID, &c.Name, &c.Notes, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) UpdateCustomer(ctx context.Context, c *Customer) error {
	tag, err := s.Pool.Exec(ctx, `UPDATE customers SET name=$2, notes=$3 WHERE id=$1`, c.ID, c.Name, c.Notes)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteCustomer(ctx context.Context, id string) error {
	tag, err := s.Pool.Exec(ctx, `DELETE FROM customers WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------------------------------------------------------------- users

func (s *Store) CreateUser(ctx context.Context, u *User) error {
	_, err := s.Pool.Exec(ctx, `INSERT INTO users (id, customer_id, email, password_hash, role, disabled)
		VALUES ($1, NULLIF($2,''), $3, $4, $5, $6)`,
		u.ID, u.CustomerID, u.Email, u.PasswordHash, u.Role, u.Disabled)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return ErrConflict
		}
	}
	return err
}

func (s *Store) scanUser(row pgx.Row) (*User, error) {
	var u User
	err := row.Scan(&u.ID, &u.CustomerID, &u.Email, &u.PasswordHash, &u.Role, &u.Disabled, &u.CreatedAt, &u.LastLoginAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

const userCols = `u.id, COALESCE(u.customer_id,''), u.email, u.password_hash, u.role, u.disabled, u.created_at, u.last_login_at`

func (s *Store) GetUserByEmail(ctx context.Context, email string) (*User, error) {
	return s.scanUser(s.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users u WHERE u.email=$1`, email))
}

func (s *Store) GetUserByID(ctx context.Context, id string) (*User, error) {
	return s.scanUser(s.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users u WHERE u.id=$1`, id))
}

func (s *Store) ListUsers(ctx context.Context, customerScope string) ([]User, error) {
	rows, err := s.Pool.Query(ctx, `SELECT `+userCols+` FROM users u
		WHERE ($1 = '' OR u.customer_id = $1) ORDER BY u.created_at`, customerScope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.CustomerID, &u.Email, &u.PasswordHash, &u.Role, &u.Disabled, &u.CreatedAt, &u.LastLoginAt); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) UpdateUserAdmin(ctx context.Context, u *User, newPasswordHash string) error {
	var tag pgconn.CommandTag
	var err error
	if newPasswordHash != "" {
		tag, err = s.Pool.Exec(ctx, `UPDATE users SET email=$2, customer_id=NULLIF($3,''), role=$4, disabled=$5, password_hash=$6 WHERE id=$1`,
			u.ID, u.Email, u.CustomerID, u.Role, u.Disabled, newPasswordHash)
	} else {
		tag, err = s.Pool.Exec(ctx, `UPDATE users SET email=$2, customer_id=NULLIF($3,''), role=$4, disabled=$5 WHERE id=$1`,
			u.ID, u.Email, u.CustomerID, u.Role, u.Disabled)
	}
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return ErrConflict
		}
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) SetUserPassword(ctx context.Context, id, hash string) error {
	tag, err := s.Pool.Exec(ctx, `UPDATE users SET password_hash=$2 WHERE id=$1`, id, hash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteUser(ctx context.Context, id string) error {
	tag, err := s.Pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) TouchLastLogin(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE users SET last_login_at=$2 WHERE id=$1`, id, time.Now())
	return err
}

func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&n)
	return n, err
}
