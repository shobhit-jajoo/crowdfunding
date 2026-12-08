// Idempotency-Key support for state-changing money endpoints (e.g. a double-clicked "Donate" or a
// network retry must not create two orders). Semantics follow the IETF draft / Stripe convention:
//   - same key + same body  -> the stored response is replayed (no second side effect)
//   - same key + other body -> 422
//   - same key still running -> 409
// Keys are scoped per user (or per IP for guests) and expire after 24 h (see maintenance job).
import { query } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { sha256Hex, canonicalize } from '../utils/crypto.js';

export function idempotent({ required = false } = {}) {
  return async (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key) return required ? next(ApiError.badRequest('Idempotency-Key header is required')) : next();
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) return next(ApiError.badRequest('Invalid Idempotency-Key'));

    const scope = req.user ? `user:${req.user.id}` : `ip:${req.ip}`;
    const requestHash = sha256Hex(`${req.method} ${req.originalUrl} ${canonicalize(req.body ?? null)}`);
    try {
      const ins = await query(
        `INSERT INTO idempotency_keys (scope, key, request_hash) VALUES ($1,$2,$3)
         ON CONFLICT (scope, key) DO NOTHING`,
        [scope, key, requestHash],
      );
      if (ins.rowCount === 0) {
        const { rows } = await query(
          `SELECT request_hash, status_code, response FROM idempotency_keys
           WHERE scope=$1 AND key=$2 AND created_at > now() - interval '24 hours'`,
          [scope, key],
        );
        const prev = rows[0];
        if (!prev) return next(ApiError.conflict('Idempotency-Key expired; use a new key'));
        if (prev.request_hash !== requestHash) {
          return next(new ApiError(422, 'Idempotency-Key was already used with a different request'));
        }
        if (prev.status_code === null) return next(ApiError.conflict('A request with this Idempotency-Key is still in progress'));
        res.set('Idempotent-Replayed', 'true');
        return res.status(prev.status_code).json(prev.response);
      }

      // First time: capture the response so retries get the identical answer.
      const json = res.json.bind(res);
      res.json = (body) => {
        const done = res.statusCode < 500
          ? query('UPDATE idempotency_keys SET status_code=$3, response=$4 WHERE scope=$1 AND key=$2', [scope, key, res.statusCode, JSON.stringify(body)])
          : query('DELETE FROM idempotency_keys WHERE scope=$1 AND key=$2', [scope, key]); // allow retry after server errors
        done.catch(() => {}).finally(() => json(body));
        return res;
      };
      next();
    } catch (e) {
      next(e);
    }
  };
}
