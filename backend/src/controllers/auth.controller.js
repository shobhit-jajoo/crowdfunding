import { asyncHandler } from '../middleware/error.js';
import { registerSchema, loginSchema } from '../validators/auth.validators.js';
import * as authService from '../services/auth.service.js';
import { config } from '../config/env.js';

const REFRESH_COOKIE = 'ft_refresh';

function refreshCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.session.cookieSecure,
    path: '/api/auth',
    maxAge: config.session.absoluteSeconds * 1000,
  };
}

function setRefreshCookie(res, token) {
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions());
}
function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
}
function ctxOf(req) {
  return { userAgent: req.headers['user-agent'], ip: req.ip };
}

export const register = asyncHandler(async (req, res) => {
  const data = registerSchema.parse(req.body);
  const { user, accessToken, refreshToken } = await authService.register(data, ctxOf(req));
  setRefreshCookie(res, refreshToken);
  res.status(201).json({ user, accessToken });
});

export const login = asyncHandler(async (req, res) => {
  const data = loginSchema.parse(req.body);
  const { user, accessToken, refreshToken } = await authService.login(data, ctxOf(req));
  setRefreshCookie(res, refreshToken);
  res.json({ user, accessToken });
});

export const refresh = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.refresh(req.cookies?.[REFRESH_COOKIE], ctxOf(req));
  setRefreshCookie(res, refreshToken);
  res.json({ user, accessToken });
});

export const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  clearRefreshCookie(res);
  res.status(204).end();
});

export const me = asyncHandler(async (req, res) => {
  res.json({ user: req.user });
});
