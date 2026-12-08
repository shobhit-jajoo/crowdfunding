import { asyncHandler } from '../middleware/error.js';
import { registerSchema, loginSchema } from '../validators/auth.validators.js';
import * as authService from '../services/auth.service.js';

export const register = asyncHandler(async (req, res) => {
  const data = registerSchema.parse(req.body);
  const { user, token } = await authService.register(data);
  res.status(201).json({ user, token });
});

export const login = asyncHandler(async (req, res) => {
  const data = loginSchema.parse(req.body);
  const { user, token } = await authService.login(data);
  res.json({ user, token });
});

export const me = asyncHandler(async (req, res) => {
  res.json({ user: req.user });
});
