import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { api, setAccessToken, clearAccessToken, tryRefresh } from '../lib/api.js';

const AuthContext = createContext(null);
const IDLE_MS = 30 * 60 * 1000; // matches the server's refresh idle window

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const lastActivity = useRef(Date.now());

  // On load, try a silent refresh using the httpOnly cookie (survives page reloads).
  useEffect(() => {
    let active = true;
    (async () => {
      const data = await tryRefresh();
      if (active) { if (data?.user) setUser(data.user); setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  const login = useCallback(async (email, password) => {
    const { user, accessToken } = await api.post('/auth/login', { email, password });
    setAccessToken(accessToken); setUser(user); lastActivity.current = Date.now();
    return user;
  }, []);

  const register = useCallback(async (payload) => {
    const { user, accessToken } = await api.post('/auth/register', payload);
    setAccessToken(accessToken); setUser(user); lastActivity.current = Date.now();
    return user;
  }, []);

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    clearAccessToken(); setUser(null);
  }, []);

  // Idle auto-logout: reset a timer on real activity; log out after IDLE_MS of inactivity.
  useEffect(() => {
    if (!user) return;
    const bump = () => { lastActivity.current = Date.now(); };
    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > IDLE_MS) logout();
    }, 60 * 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(timer);
    };
  }, [user, logout]);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
