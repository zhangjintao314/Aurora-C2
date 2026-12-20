package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

const commandCols = `c.id, c.agent_id, COALESCE(c.operator_id,''), c.operator_email, c.type,
	c.args, c.status, c.output, c.error, COALESCE(c.result, 'null'::jsonb),
	c.created_at, c.sent_at, c.completed_at`

func scanCommand(row interface{ Scan(...any) error }) (*Command, error) {
	var c Command
	var args, result json.RawMessage
	err := row.Scan(&c.ID, &c.AgentID, &c.OperatorID, &c.OperatorEmail, &c.Type,
		&args, &c.Status, &c.Output, &c.Error, &result, &c.CreatedAt, &c.SentAt, &c.CompletedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	c.Args = args
	c.Result = result
	return &c, nil
}

func (s *Store) CreateCommand(ctx context.Context, c *Command) error {
	args := c.Args
	if len(args) == 0 {
		args = []byte("{}")
	}
	_, err := s.Pool.Exec(ctx, `INSERT INTO commands (id, agent_id, operator_id, operator_email, type, args, status)
		VALUES ($1, $2, NULLIF($3,''), $4, $5, $6, $7)`,
		c.ID, c.AgentID, c.OperatorID, c.OperatorEmail, c.Type, args, c.Status)
	return err
}

func (s *Store) SetCommandSent(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE commands SET status='sent', sent_at=now() WHERE id=$1 AND status='queued'`, id)
	return err
}

func (s *Store) CompleteCommand(ctx context.Context, id, status, output, errMsg string, result []byte) error {
	if len(result) == 0 {
		result = []byte("null")
	}
	_, err := s.Pool.Exec(ctx, `UPDATE commands SET status=$2, output=$3, error=$4, result=$5, completed_at=now() WHERE id=$1`,
		id, status, output, errMsg, result)
	return err
}

// FailInFlight marks sent commands as failed after the agent link drops.
func (s *Store) FailInFlight(ctx context.Context, agentID, reason string) ([]string, error) {
	rows, err := s.Pool.Query(ctx, `UPDATE commands SET status='error', error=$2, completed_at=now()
		WHERE agent_id=$1 AND status='sent' RETURNING id`, agentID, reason)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Store) GetCommand(ctx context.Context, id string) (*Command, error) {
	return scanCommand(s.Pool.QueryRow(ctx, `SELECT `+commandCols+` FROM commands c WHERE c.id=$1`, id))
}

func (s *Store) ListCommands(ctx context.Context, agentID string, limit int) ([]Command, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.Pool.Query(ctx, `SELECT `+commandCols+` FROM commands c WHERE c.agent_id=$1
		ORDER BY c.created_at DESC LIMIT $2`, agentID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Command{}
	for rows.Next() {
		c, err := scanCommand(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *c)
	}
	return out, rows.Err()
}

func (s *Store) ListQueuedCommands(ctx context.Context, agentID string, limit int) ([]Command, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := s.Pool.Query(ctx, `SELECT `+commandCols+` FROM commands c WHERE c.agent_id=$1 AND c.status='queued'
		ORDER BY c.created_at LIMIT $2`, agentID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Command{}
	for rows.Next() {
		c, err := scanCommand(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *c)
	}
	return out, rows.Err()
}

func (s *Store) CancelCommand(ctx context.Context, id string) (bool, error) {
	tag, err := s.Pool.Exec(ctx, `UPDATE commands SET status='cancelled', completed_at=now()
		WHERE id=$1 AND status='queued'`, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// CompleteStaleCommands marks commands that have been sent without a result
// for longer than the given age as timed out.
func (s *Store) CompleteStaleCommands(ctx context.Context, agentID string, age time.Duration) ([]string, error) {
	rows, err := s.Pool.Query(ctx, `UPDATE commands SET status='timeout', error='result timeout', completed_at=now()
		WHERE agent_id=$1 AND status='sent' AND sent_at < now() - $2::interval RETURNING id`,
		agentID, age.String())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func makeJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		return []byte("{}")
	}
	return b
}
