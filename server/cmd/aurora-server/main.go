// Command aurora-server runs the Aurora C2 control plane.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"aurora-c2/pkg/ids"
	"aurora-c2/server/internal/api"
	"aurora-c2/server/internal/auth"
	"aurora-c2/server/internal/builder"
	"aurora-c2/server/internal/config"
	"aurora-c2/server/internal/hub"
	"aurora-c2/server/internal/store"
)

func main() {
	cfg := config.Load()
	log := newLogger(cfg.LogLevel)
	ctx := context.Background()

	if cfg.JWTSecretGenerated {
		log.Warn("AURORA_JWT_SECRET is not set; using an ephemeral secret (sessions invalidate on restart)")
	}

	st, err := store.Open(ctx, cfg.DBDSN)
	if err != nil {
		log.Error("database unavailable", "err", err)
		os.Exit(1)
	}
	defer st.Close()

	if err := seedAdmin(ctx, cfg, st, log); err != nil {
		log.Error("could not seed administrator", "err", err)
		os.Exit(1)
	}

	h, err := hub.New(st, log, cfg.DataDir, cfg.ProxyBind, cfg.ProxyPortMin, cfg.ProxyPortMax)
	if err != nil {
		log.Error("could not initialize hub", "err", err)
		os.Exit(1)
	}
	b := builder.New(cfg.AgentTemplate, h.DataDir())
	am := auth.New(cfg.JWTSecret, cfg.TokenTTL)
	apiServer := api.New(cfg, log, st, h, b, am)

	httpServer := &http.Server{
		Addr:              cfg.Listen,
		Handler:           apiServer.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}

	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
		<-sig
		log.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
	}()

	log.Info("aurora control plane listening", "addr", cfg.Listen, "tls", cfg.TLSCert != "" || cfg.TLSKey != "",
		"dataDir", h.DataDir(), "template", cfg.AgentTemplate, "templateAvailable", b.Available())

	if cfg.TLSCert != "" || cfg.TLSKey != "" {
		if cfg.TLSCert == "" || cfg.TLSKey == "" {
			log.Error("both AURORA_TLS_CERT and AURORA_TLS_KEY are required for TLS")
			os.Exit(1)
		}
		err = httpServer.ListenAndServeTLS(cfg.TLSCert, cfg.TLSKey)
	} else {
		err = httpServer.ListenAndServe()
	}
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("http server stopped", "err", err)
		os.Exit(1)
	}
}

func newLogger(level string) *slog.Logger {
	var lvl slog.Level
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		lvl = slog.LevelDebug
	case "warn", "warning":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	return slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: lvl}))
}

func seedAdmin(ctx context.Context, cfg *config.Config, st *store.Store, log *slog.Logger) error {
	n, err := st.CountUsers(ctx)
	if err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	hash, err := auth.HashPassword(cfg.AdminPassword)
	if err != nil {
		return err
	}
	u := &store.User{
		ID:           ids.New(),
		Email:        cfg.AdminEmail,
		PasswordHash: hash,
		Role:         "admin",
	}
	if err := st.CreateUser(ctx, u); err != nil {
		if errors.Is(err, store.ErrConflict) {
			return nil
		}
		return err
	}
	log.Info("seeded initial administrator", "email", u.Email)
	if cfg.AdminPassword == "AuroraAdmin!2025" {
		log.Warn("default administrator password in use; set AURORA_ADMIN_PASSWORD before exposing the server")
	}
	return nil
}
