import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, AUTH_EXPIRED_EVENT, TOKEN_KEY, api, clearToken, getToken, setToken as persistToken } from '../api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const handleExpired = () => {
      if (cancelled) return;
      setUser(null);
      setTokenState(getToken());
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired);

    const stored = getToken();
    if (!stored) {
      setTokenState(null);
      setLoading(false);
      return () => {
        cancelled = true;
        window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
      };
    }

    setTokenState(stored);
    api
      .me()
      .then((result) => {
        if (cancelled) return;
        setUser(result.user);
        setTokenState(getToken());
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setUser(null);
        // A 401 has already cleared the token. For network/server failures we
        // leave the stored token in place and show the login screen.
        if (error instanceof ApiError && error.status === 401) clearToken();
        setTokenState(getToken());
        setLoading(false);
      });

    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    };
  }, []);

  // Keep tabs in sync when another tab signs in, changes account, or signs out.
  useEffect(() => {
    let disposed = false;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== TOKEN_KEY) return;
      const next = getToken();
      if (!next) {
        setUser(null);
        setTokenState(null);
        return;
      }
      setTokenState(next);
      api
        .me()
        .then((result) => {
          if (disposed || getToken() !== next) return;
          setUser(result.user);
        })
        .catch(() => {
          if (disposed || getToken() !== next) return;
          setUser(null);
        });
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      disposed = true;
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  async function login(email: string, password: string): Promise<void> {
    const result = await api.login(email, password);
    persistToken(result.token);
    setTokenState(result.token);
    setUser(result.user);
  }

  async function logout(): Promise<void> {
    try {
      await api.logout();
    } catch {
      // Signing out locally should still succeed if the API call fails.
    } finally {
      clearToken();
      setUser(null);
      setTokenState(null);
    }
  }

  return <AuthContext.Provider value={{ user, token, loading, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
