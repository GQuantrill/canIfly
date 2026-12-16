import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setUnauthorizedHandler } from '../api/client';
import { rememberFittingsGrant } from '../lib/fittings';
import { AuthContext, type AuthUser } from './AuthContext';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    return () => setUnauthorizedHandler(null);
  }, []);

  // Only an answer from the server decides "not logged in". A failed request
  // (server restarting, network) is retried, backing off to every 15s.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const check = () => {
      api<{ user: AuthUser | null }>('/auth/me')
        .then((d) => { if (!cancelled) { rememberFittingsGrant(d.user?.scopes); setUser(d.user); setLoading(false); } })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof ApiError && err.status === 401) { setUser(null); setLoading(false); return; }
          timer = setTimeout(check, Math.min(15_000, 2_000 * 2 ** attempt));
          attempt += 1;
        });
    };
    check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' });
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, logout }), [user, loading, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
