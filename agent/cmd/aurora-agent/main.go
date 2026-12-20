// Command aurora-agent is the Windows endpoint for Aurora C2. Configuration
// is read from an embedded/sealed trailer (produced by the builder) and can
// be overridden with command-line flags for development.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/windows"

	"aurora-c2/agent/internal/agent"
	"aurora-c2/agent/internal/win"
	"aurora-c2/pkg/agentcfg"
)

func main() {
	var (
		serverFlag    string
		licenseFlag   string
		nameFlag      string
		mutexFlag     string
		persistFlag   bool
		insecureFlag  bool
		debugFlag     bool
		delayFlag     int
		heartbeatFlag int
	)
	flag.StringVar(&serverFlag, "server", "", "C2 base URL (http/https/ws/wss)")
	flag.StringVar(&licenseFlag, "license", "", "enrollment (license) key")
	flag.StringVar(&nameFlag, "name", "", "agent display name")
	flag.StringVar(&mutexFlag, "mutex", "", "single-instance mutex name")
	flag.BoolVar(&persistFlag, "persist", false, "install run-key autostart")
	flag.BoolVar(&insecureFlag, "insecure", false, "skip TLS verification (development only)")
	flag.BoolVar(&debugFlag, "debug", false, "log to stderr at debug level")
	flag.IntVar(&delayFlag, "delay", -1, "startup delay in seconds")
	flag.IntVar(&heartbeatFlag, "heartbeat", -1, "heartbeat interval in seconds")
	flag.Parse()

	cfg, _, cfgErr := agentcfg.ReadSelf()
	if cfgErr != nil || cfg == nil {
		cfg = &agentcfg.Config{}
	}
	set := map[string]bool{}
	flag.Visit(func(f *flag.Flag) { set[f.Name] = true })
	if set["server"] {
		cfg.ServerURL = serverFlag
	}
	if set["license"] {
		cfg.LicenseKey = licenseFlag
	}
	if set["name"] {
		cfg.Name = nameFlag
	}
	if set["mutex"] {
		cfg.Mutex = mutexFlag
	}
	if set["persist"] {
		cfg.Persist = persistFlag
	}
	if set["insecure"] {
		cfg.InsecureTLS = insecureFlag
	}
	if set["delay"] {
		cfg.StartupDelaySec = delayFlag
	}
	if set["heartbeat"] {
		cfg.HeartbeatSec = heartbeatFlag
	}
	if cfg.ServerURL == "" || cfg.LicenseKey == "" {
		fmt.Fprintln(os.Stderr, "no configuration: build a personalized agent or pass -server and -license")
		os.Exit(2)
	}
	if cfg.HeartbeatSec < 5 {
		cfg.HeartbeatSec = 15
	}
	if cfg.StartupDelaySec < 0 {
		cfg.StartupDelaySec = 0
	}
	if cfg.Name == "" {
		cfg.Name = win.Hostname()
	}
	if cfg.Mutex == "" {
		sum := sha256.Sum256([]byte(cfg.LicenseKey + "|" + cfg.Name))
		cfg.Mutex = `Local\AuroraAgent-` + hex.EncodeToString(sum[:8])
	}

	logger, closeLog := buildLogger(debugFlag)
	defer closeLog()
	win.EnableDPIAwareness()

	a, err := agent.New(*cfg, logger)
	if err != nil {
		logger.Error("could not initialize agent", "err", err)
		os.Exit(1)
	}
	handle, already, err := win.SingleInstance(cfg.Mutex)
	if err != nil {
		logger.Warn("single-instance check failed; continuing", "err", err)
	} else {
		defer windows.CloseHandle(handle)
		if already {
			logger.Info("another agent instance is already running")
			return
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := a.Run(ctx); err != nil {
		logger.Error("agent stopped", "err", err)
		os.Exit(1)
	}
}

func buildLogger(debug bool) (*slog.Logger, func()) {
	if debug {
		return slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelDebug})), func() {}
	}
	dir := filepath.Join(os.Getenv("LOCALAPPDATA"), "Aurora")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return slog.New(slog.NewTextHandler(io.Discard, nil)), func() {}
	}
	path := filepath.Join(dir, "agent.log")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return slog.New(slog.NewTextHandler(io.Discard, nil)), func() {}
	}
	return slog.New(slog.NewTextHandler(f, &slog.HandlerOptions{Level: slog.LevelInfo})), func() { _ = f.Close() }
}
