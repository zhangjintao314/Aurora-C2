package api

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"aurora-c2/server/internal/auth"
	"aurora-c2/server/internal/store"
	"aurora-c2/pkg/ids"
)

// ---------------------------------------------------------------- helpers

func validEmail(email string) bool {
	return len(email) >= 3 && len(email) <= 254 && strings.Contains(email, "@") &&
		!strings.ContainsAny(email, " \t\r\n<>")
}

func validRole(role string) bool {
	return role == roleViewer || role == roleOperator || role == roleAdmin
}

func (s *Server) countGlobalAdmins(ctx context.Context) (int, error) {
	var n int
	err := s.store.Pool.QueryRow(ctx, `SELECT count(*) FROM users WHERE role='admin' AND customer_id IS NULL`).Scan(&n)
	return n, err
}

func (s *Server) isLastGlobalAdmin(ctx context.Context, target *store.User) (bool, error) {
	if target.Role != roleAdmin || target.CustomerID != "" {
		return false, nil
	}
	n, err := s.countGlobalAdmins(ctx)
	if err != nil {
		return false, err
	}
	return n <= 1, nil
}

// ---------------------------------------------------------------- customers

func (s *Server) handleListCustomers(w http.ResponseWriter, r *http.Request, u *store.User) {
	var list []store.Customer
	var err error
	if isGlobal(u) {
		list, err = s.store.ListCustomers(r.Context())
	} else {
		var c *store.Customer
		c, err = s.store.GetCustomer(r.Context(), u.CustomerID)
		if err == nil {
			list = []store.Customer{*c}
		}
	}
	if err != nil {
		writeStoreError(w, err, "could not load customers")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": list})
}

type customerRequest struct {
	Name  string `json:"name"`
	Notes string `json:"notes"`
}

func (s *Server) handleCreateCustomer(w http.ResponseWriter, r *http.Request, u *store.User) {
	if !isGlobal(u) {
		writeError(w, http.StatusForbidden, "only a global administrator can manage customers")
		return
	}
	var req customerRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len(req.Name) > 120 {
		writeError(w, http.StatusBadRequest, "customer name is required")
		return
	}
	c := &store.Customer{ID: ids.New(), Name: req.Name, Notes: strings.TrimSpace(req.Notes)}
	if err := s.store.CreateCustomer(r.Context(), c); err != nil {
		writeError(w, http.StatusInternalServerError, "could not create customer")
		return
	}
	s.audit(r, u, "customer.create", c.ID, map[string]any{"name": c.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"customer": c})
}

func (s *Server) handleUpdateCustomer(w http.ResponseWriter, r *http.Request, u *store.User) {
	if !isGlobal(u) {
		writeError(w, http.StatusForbidden, "only a global administrator can manage customers")
		return
	}
	id := r.PathValue("id")
	c, err := s.store.GetCustomer(r.Context(), id)
	if err != nil {
		writeStoreError(w, err, "customer not found")
		return
	}
	var req customerRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 120 {
		writeError(w, http.StatusBadRequest, "customer name is required")
		return
	}
	c.Name = name
	c.Notes = strings.TrimSpace(req.Notes)
	if err := s.store.UpdateCustomer(r.Context(), c); err != nil {
		writeStoreError(w, err, "could not update customer")
		return
	}
	s.audit(r, u, "customer.update", c.ID, map[string]any{"name": c.Name})
	writeJSON(w, http.StatusOK, map[string]any{"customer": c})
}

func (s *Server) handleDeleteCustomer(w http.ResponseWriter, r *http.Request, u *store.User) {
	if !isGlobal(u) {
		writeError(w, http.StatusForbidden, "only a global administrator can manage customers")
		return
	}
	id := r.PathValue("id")
	var refs int
	err := s.store.Pool.QueryRow(r.Context(), `SELECT
		(SELECT count(*) FROM users WHERE customer_id=$1) +
		(SELECT count(*) FROM licenses WHERE customer_id=$1) +
		(SELECT count(*) FROM agents WHERE customer_id=$1)`, id).Scan(&refs)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not check customer references")
		return
	}
	if refs > 0 {
		writeError(w, http.StatusConflict, "customer still has users, licenses or agents")
		return
	}
	if err := s.store.DeleteCustomer(r.Context(), id); err != nil {
		writeStoreError(w, err, "could not delete customer")
		return
	}
	s.audit(r, u, "customer.delete", id, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// ---------------------------------------------------------------- users

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request, u *store.User) {
	scope := ""
	if !isGlobal(u) {
		scope = u.CustomerID
	}
	list, err := s.store.ListUsers(r.Context(), scope)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list users")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": list})
}

type userCreateRequest struct {
	Email      string `json:"email"`
	Password   string `json:"password"`
	Role       string `json:"role"`
	CustomerID string `json:"customerId"`
}

func (s *Server) handleCreateUser(w http.ResponseWriter, r *http.Request, u *store.User) {
	var req userCreateRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	if !validEmail(req.Email) {
		writeError(w, http.StatusBadRequest, "a valid email is required")
		return
	}
	if len(req.Password) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	if !validRole(req.Role) {
		writeError(w, http.StatusBadRequest, "role must be admin, operator or viewer")
		return
	}
	if !isGlobal(u) {
		if req.CustomerID != "" && req.CustomerID != u.CustomerID {
			writeError(w, http.StatusForbidden, "cannot create users for another customer")
			return
		}
		req.CustomerID = u.CustomerID
		if req.Role == roleAdmin {
			writeError(w, http.StatusForbidden, "tenant administrators cannot create administrators")
			return
		}
	}
	if req.CustomerID != "" && !s.isValidCustomer(req.CustomerID) {
		writeError(w, http.StatusBadRequest, "customer not found")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not hash password")
		return
	}
	nu := &store.User{
		ID:           ids.New(),
		CustomerID:   req.CustomerID,
		Email:        req.Email,
		PasswordHash: hash,
		Role:         req.Role,
	}
	if err := s.store.CreateUser(r.Context(), nu); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "email already exists")
			return
		}
		writeError(w, http.StatusInternalServerError, "could not create user")
		return
	}
	s.audit(r, u, "user.create", nu.ID, map[string]any{"email": nu.Email, "role": nu.Role, "customerId": nu.CustomerID})
	writeJSON(w, http.StatusCreated, map[string]any{"user": nu})
}

type userUpdateRequest struct {
	Email      *string `json:"email"`
	Password   *string `json:"password"`
	Role       *string `json:"role"`
	CustomerID *string `json:"customerId"`
	Disabled   *bool   `json:"disabled"`
}

func (s *Server) handleUpdateUser(w http.ResponseWriter, r *http.Request, u *store.User) {
	target, err := s.store.GetUserByID(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err, "user not found")
		return
	}
	if !isGlobal(u) {
		if target.CustomerID != u.CustomerID || target.Role == roleAdmin {
			writeError(w, http.StatusForbidden, "cannot modify this user")
			return
		}
	}
	var req userUpdateRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	next := *target
	passwordHash := ""
	if req.Email != nil {
		email := strings.ToLower(strings.TrimSpace(*req.Email))
		if !validEmail(email) {
			writeError(w, http.StatusBadRequest, "a valid email is required")
			return
		}
		next.Email = email
	}
	if req.Role != nil {
		if !validRole(*req.Role) {
			writeError(w, http.StatusBadRequest, "role must be admin, operator or viewer")
			return
		}
		if !isGlobal(u) && *req.Role == roleAdmin {
			writeError(w, http.StatusForbidden, "tenant administrators cannot grant the admin role")
			return
		}
		next.Role = *req.Role
	}
	if req.CustomerID != nil {
		if !isGlobal(u) {
			if *req.CustomerID != "" && *req.CustomerID != u.CustomerID {
				writeError(w, http.StatusForbidden, "cannot move users to another customer")
				return
			}
		} else {
			if *req.CustomerID != "" && !s.isValidCustomer(*req.CustomerID) {
				writeError(w, http.StatusBadRequest, "customer not found")
				return
			}
			next.CustomerID = *req.CustomerID
		}
	}
	if req.Disabled != nil {
		if target.ID == u.ID && *req.Disabled {
			writeError(w, http.StatusBadRequest, "you cannot disable your own account")
			return
		}
		next.Disabled = *req.Disabled
	}
	if target.Role == roleAdmin && target.CustomerID == "" {
		demoting := next.Role != roleAdmin || next.CustomerID != "" || next.Disabled
		if demoting {
			last, err := s.isLastGlobalAdmin(r.Context(), target)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "could not check administrators")
				return
			}
			if last {
				writeError(w, http.StatusConflict, "cannot remove the last global administrator")
				return
			}
		}
	}
	if req.Password != nil && *req.Password != "" {
		if len(*req.Password) < 8 {
			writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
			return
		}
		hash, err := auth.HashPassword(*req.Password)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "could not hash password")
			return
		}
		passwordHash = hash
	}
	if err := s.store.UpdateUserAdmin(r.Context(), &next, passwordHash); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "email already exists")
			return
		}
		writeStoreError(w, err, "could not update user")
		return
	}
	s.audit(r, u, "user.update", next.ID, map[string]any{"email": next.Email, "role": next.Role, "disabled": next.Disabled})
	writeJSON(w, http.StatusOK, map[string]any{"user": &next})
}

func (s *Server) handleDeleteUser(w http.ResponseWriter, r *http.Request, u *store.User) {
	target, err := s.store.GetUserByID(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err, "user not found")
		return
	}
	if target.ID == u.ID {
		writeError(w, http.StatusBadRequest, "you cannot delete your own account")
		return
	}
	if !isGlobal(u) {
		if target.CustomerID != u.CustomerID || target.Role == roleAdmin {
			writeError(w, http.StatusForbidden, "cannot delete this user")
			return
		}
	}
	last, err := s.isLastGlobalAdmin(r.Context(), target)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not check administrators")
		return
	}
	if last {
		writeError(w, http.StatusConflict, "cannot delete the last global administrator")
		return
	}
	if err := s.store.DeleteUser(r.Context(), target.ID); err != nil {
		writeStoreError(w, err, "could not delete user")
		return
	}
	s.audit(r, u, "user.delete", target.ID, map[string]any{"email": target.Email})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
