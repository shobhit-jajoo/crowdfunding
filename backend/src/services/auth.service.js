import { ApiError } from '../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { signToken } from '../utils/jwt.js';
import * as userModel from '../models/user.model.js';

function tokenFor(user) {
  return signToken({ sub: user.id, role: user.role, email: user.email });
}

export async function register({ full_name, email, password, role }) {
  if (await userModel.emailExists(email)) {
    throw ApiError.conflict('An account with this email already exists');
  }
  const passwordHash = await hashPassword(password);
  const user = await userModel.createUser({ email, fullName: full_name, passwordHash, role });
  return { user, token: tokenFor(user) };
}

export async function login({ email, password }) {
  const record = await userModel.findByEmailWithHash(email);
  // Same generic error whether the email is unknown or the password is wrong (no user enumeration).
  const genericFail = ApiError.unauthorized('Invalid email or password');
  if (!record) {
    await verifyPassword(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinv'); // constant-time-ish
    throw genericFail;
  }
  const ok = await verifyPassword(password, record.password_hash);
  if (!ok) throw genericFail;
  if (!record.is_active) throw ApiError.forbidden('This account is disabled');

  const user = {
    id: record.id,
    email: record.email,
    full_name: record.full_name,
    role: record.role,
    is_active: record.is_active,
  };
  return { user, token: tokenFor(user) };
}
