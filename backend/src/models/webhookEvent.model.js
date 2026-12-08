// Webhook event ledger: a signed event is processed at most once per event id.
import { query } from '../db/pool.js';

/** Claim an event id. Returns true if this is the first time we see it, false for a duplicate. */
export async function claim({ eventId, eventType, payloadHash }) {
  const { rowCount } = await query(
    `INSERT INTO webhook_events (event_id, event_type, payload_sha256) VALUES ($1,$2,$3)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, eventType, payloadHash],
  );
  return rowCount === 1;
}

export async function setResult(eventId, result) {
  await query('UPDATE webhook_events SET result=$2 WHERE event_id=$1', [eventId, result]);
}

/** Release a claim when processing crashed, so Razorpay's retry can be processed. */
export async function release(eventId) {
  await query('DELETE FROM webhook_events WHERE event_id=$1 AND result IS NULL', [eventId]);
}
