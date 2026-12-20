// Package config loads server configuration from the environment.
package config

import (
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"aurora-c2/pkg/ids"
)

type Config struct {
	Listen           string
	DBDSN            string
	JWTSecret        string
	JWTSecretGenerated bool
	AdminEmail       string
	AdminPassword    string
	DataDir          string
	AgentTemplate    string
	PublicURL        string
	TLSCert          string
	TLSKey           string
	ProxyBind        string
	ProxyPortMin     int
	ProxyPortMax     int
	CORSOrigins      []string
	TokenTTL         time.Duration
	LogLevel         string
	FrontendDir      string
}

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

// Load reads the configuration and applies development-friendly defaults.
func Load() *Config {
	c := &Config{
		Listen:        env("AURORA_LISTEN", ":8080"),
		DBDSN:         env("AURORA_DB_DSN", "postgres://aurora@127.0.0.1:5432/aurora?sslmode=disable"),
		JWTSecret:     env("AURORA_JWT_SECRET", ""),
		AdminEmail:    strings.ToLower(env("AURORA_ADMIN_EMAIL", "admin@aurora.local")),
		AdminPassword: env("AURORA_ADMIN_PASSWORD", "AuroraAdmin!2025"),
		DataDir:       env("AURORA_DATA_DIR", "./data"),
		PublicURL:     strings.TrimRight(env("AURORA_PUBLIC_URL", ""), "/"),
		TLSCert:       env("AURORA_TLS_CERT", ""),
		TLSKey:        env("AURORA_TLS_KEY", ""),
		ProxyBind:     env("AURORA_PROXY_BIND", "127.0.0.1"),
		ProxyPortMin:  envInt("AURORA_PROXY_PORT_MIN", 19000),
		ProxyPortMax:  envInt("AURORA_PROXY_PORT_MAX", 19100),
		TokenTTL:      time.Duration(envInt("AURORA_TOKEN_TTL_HOURS", 12)) * time.Hour,
		LogLevel:      env("AURORA_LOG_LEVEL", "info"),
		FrontendDir:   env("AURORA_FRONTEND_DIR", ""),
	}
	c.AgentTemplate = env("AURORA_AGENT_TEMPLATE", c.DataDir+"/agent-template.exe")
	if c.JWTSecret == "" {
		c.JWTSecret = ids.Token(32)
		c.JWTSecretGenerated = true
	}
	for _, o := range strings.Split(env("AURORA_CORS_ORIGINS", "*"), ",") {
		if s := strings.TrimSpace(o); s != "" {
			c.CORSOrigins = append(c.CORSOrigins, s)
		}
	}
	if c.ProxyPortMin <= 0 || c.ProxyPortMax < c.ProxyPortMin {
		c.ProxyPortMin = 19000
		c.ProxyPortMax = 19100
	}
	return c
}

// ValidateServerURL checks that an agent server URL is usable.
func ValidateServerURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return err
	}
	switch u.Scheme {
	case "http", "https", "ws", "wss":
	default:
		return errInvalidURL
	}
	if u.Host == "" {
		return errInvalidURL
	}
	return nil
}

type urlError string

func (e urlError) Error() string { return string(e) }

const errInvalidURL = urlError("server URL must be http(s):// or ws(s):// with a host")
