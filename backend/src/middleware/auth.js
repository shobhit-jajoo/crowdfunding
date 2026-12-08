// Authentication + authorization middleware. Roles are enforced HERE on the backend,
// independently of anything the frontend does.
import { ApiError } from '../utils/ApiError.js';
import { verifyToken } from '../utils/jwt.js';
import * as userModel from '../models/user.model.js';

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw ApiError.unauthorized('Authentication required');

    let claims;
    try {
      claims = verifyToken(token);
    } catch {
      throw ApiError.unauthorized('Invalid or expired token');
    }

    // Re-load the user so role/active status is always current (not just what the token claimed).
    const user = await userModel.findById(claims.sub);
    if (!user || !user.is_active) throw ApiError.unauthorized('Account not found or disabled');

    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized('Authentication required'));
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden('You do not have access to this resource'));
    next();
  };
}
