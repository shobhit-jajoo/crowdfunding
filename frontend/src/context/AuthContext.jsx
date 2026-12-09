import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { api, setAccessToken, clearAccessToken, tryRefresh } from '../lib/api.js';
import { signInWithPasskey } from '../lib/passkey.js';
import { getGoogleIdToken } from '../lib/google.js';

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

  const startSession = useCallback(({ user, accessToken }) => {
    setAccessToken(accessToken); setUser(user); lastActivity.current = Date.now();
    return user;
  }, []);

  // Step 1: password (+ bot check). Returns { mfaRequired, mfaToken } when a second factor is needed.
  const login = useCallback(async (email, password, captchaToken) => {
    const data = await api.post('/auth/login', { email, password, captcha_token: captchaToken });
    if (data.mfa_required) return { mfaRequired: true, mfaToken: data.mfa_token };
    return { user: startSession(data) };
  }, [startSession]);

  // Google (Firebase) sign-in / sign-up. Same MFA rule as passwords.
  const loginWithGoogle = useCallback(async (role) => {
    const idToken = await getGoogleIdToken();
    const data = await api.post('/auth/google', { id_token: idToken, role });
    if (data.mfa_required) return { mfaRequired: true, mfaToken: data.mfa_token };
    return { user: startSession(data) };
  }, [startSession]);

  // Passkey sign-in (fingerprint / face / device PIN). It is phishing-resistant and already two-factor.
  const loginWithPasskey = useCallback(async () => startSession(await signInWithPasskey()), [startSession]);

  // Step 2: authenticator code or one-time recovery code.
  const verifyMfa = useCallback(async (mfaToken, { code, recoveryCode }) => {
    const data = await api.post('/auth/login/mfa', { mfa_token: mfaToken, code: code || undefined, recovery_code: recoveryCode || undefined });
    return startSession(data);
  }, [startSession]);

  const reloadUser = useCallback(async () => {
    const { user } = await api.get('/auth/me');
    setUser(user);
    return user;
  }, []);

  const register = useCallback(async (payload) => startSession(await api.post('/auth/register', payload)), [startSession]);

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
    <AuthContext.Provider value={{ user, loading, login, loginWithGoogle, loginWithPasskey, verifyMfa, register, logout, reloadUser, startSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
