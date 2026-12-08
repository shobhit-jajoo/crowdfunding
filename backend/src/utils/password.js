// Password hashing with bcrypt. Only hashes are ever stored; plaintext never persists or is logged.
import bcrypt from 'bcryptjs';
import { config } from '../config/env.js';

export async function hashPassword(plain) {
  return bcrypt.hash(plain, config.bcryptRounds);
}

export async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}
