import { asyncHandler } from '../middleware/error.js';
import {
  registerSchema, loginSchema, mfaLoginSchema, mfaCodeSchema, reauthSchema, changePasswordSchema, changeEmailSchema,
  googleSignInSchema, googleLinkSchema,
} from '../validators/auth.validators.js';
import * as authService from '../services/auth.service.js';
import { config } from '../config/env.js';

const REFRESH_COOKIE = 'ft_refresh';

// SameSite=Strict + HttpOnly + Secure (prod) + scoped path: the refresh token is never readable by JS
// and never sent on cross-site requests.
function refreshCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.session.cookieSecure,
    path: '/api/auth',
    maxAge: config.session.absoluteSeconds * 1000,
  };
}

const setRefreshCookie = (res, token) => res.cookie(REFRESH_COOKIE, token, refreshCookieOptions());
const clearRefreshCookie = (res) => res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
const ctxOf = (req) => ({ userAgent: req.headers['user-agent'], ip: req.ip });

function sendSession(res, { user, accessToken, refreshToken }, status = 200) {
  setRefreshCookie(res, refreshToken);
  res.status(status).json({ user, accessToken });
}

export const register = asyncHandler(async (req, res) => {
  const data = registerSchema.parse(req.body);
  sendSession(res, await authService.register(data, ctxOf(req)), 201);
});

export const login = asyncHandler(async (req, res) => {
  const data = loginSchema.parse(req.body);
  const result = await authService.login(data, ctxOf(req));
  if (result.mfaRequired) return res.json({ mfa_required: true, mfa_token: result.mfaToken });
  sendSession(res, result);
});

export const loginMfa = asyncHandler(async (req, res) => {
  const data = mfaLoginSchema.parse(req.body);
  sendSession(res, await authService.completeMfaLogin(data, ctxOf(req)));
});

export const refresh = asyncHandler(async (req, res) => {
  sendSession(res, await authService.refresh(req.cookies?.[REFRESH_COOKIE]));
});

export const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.cookies?.[REFRESH_COOKIE], ctxOf(req));
  clearRefreshCookie(res);
  res.status(204).end();
});

export const me = asyncHandler(async (req, res) => {
  res.json({ user: authService.publicUser(req.user) });
});

export const reauth = asyncHandler(async (req, res) => {
  const data = reauthSchema.parse(req.body);
  res.json(await authService.reauthenticate(req.user, req.session.id, data, ctxOf(req)));
});

export const changePassword = asyncHandler(async (req, res) => {
  const data = changePasswordSchema.parse(req.body);
  sendSession(res, await authService.changePassword(req.user, data, ctxOf(req)));
});

export const changeEmail = asyncHandler(async (req, res) => {
  const data = changeEmailSchema.parse(req.body);
  res.json({ user: await authService.changeEmail(req.user, req.session.id, data, ctxOf(req)) });
});

export const mfaSetup = asyncHandler(async (req, res) => {
  res.json(await authService.beginMfaSetup(req.user));
});

export const mfaEnable = asyncHandler(async (req, res) => {
  const data = mfaCodeSchema.parse(req.body);
  res.json(await authService.confirmMfaSetup(req.user, data, ctxOf(req)));
});

export const mfaDisable = asyncHandler(async (req, res) => {
  res.json(await authService.disableMfa(req.user, ctxOf(req)));
});

export const mfaRecoveryCodes = asyncHandler(async (req, res) => {
  res.json(await authService.regenerateRecoveryCodes(req.user, ctxOf(req)));
});

export const google = asyncHandler(async (req, res) => {
  const data = googleSignInSchema.parse(req.body);
  const result = await authService.googleSignIn(data, ctxOf(req));
  if (result.mfaRequired) return res.json({ mfa_required: true, mfa_token: result.mfaToken });
  sendSession(res, result, result.created ? 201 : 200);
});

export const googleLink = asyncHandler(async (req, res) => {
  res.json({ user: await authService.linkGoogle(req.user, googleLinkSchema.parse(req.body), ctxOf(req)) });
});

export const googleUnlink = asyncHandler(async (req, res) => {
  res.json({ user: await authService.unlinkGoogle(req.user, ctxOf(req)) });
});
