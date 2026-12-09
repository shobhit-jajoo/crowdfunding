// Audit-log head anchoring — offline behaviour (Fabric disabled in tests). Live anchoring by the
// Auditor org is covered by tests/live/audit-anchor-live.mjs.
import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, createUserAndLogin, pool } from './helpers.js';
import { anchorAuditHead, verifyAnchors } from '../src/services/auditAnchor.service.js';
import * as audit from '../src/services/audit.service.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(resetDb);

const H = (c) => c.repeat(64);

test('with Fabric disabled, anchoring is a no-op that says why', async () => {
  await audit.record('test.event');
  assert.deepEqual(await anchorAuditHead(), { anchored: false, reason: 'fabric_disabled' });
});

test('audit_anchors rows are evidence: hash/seq/stream immutable, no delete, status may progress', async () => {
  const { rows: [a] } = await pool.query(
    'INSERT INTO audit_anchors (stream_id, seq, head_hash) VALUES ($1, 1, $2) RETURNING id', [H('a'), H('b')],
  );
  await assert.rejects(pool.query('UPDATE audit_anchors SET head_hash=$2 WHERE id=$1', [a.id, H('c')]), /immutable/);
  await assert.rejects(pool.query('UPDATE audit_anchors SET seq=2 WHERE id=$1', [a.id]), /immutable/);
  await assert.rejects(pool.query('DELETE FROM audit_anchors WHERE id=$1', [a.id]), /append-only/);
  const upd = await pool.query("UPDATE audit_anchors SET commit_status='committed', fabric_tx_id='tx1' WHERE id=$1", [a.id]);
  assert.equal(upd.rowCount, 1);
});

test('verification flags an anchor that no longer matches the audit log (tamper evidence)', async () => {
  await audit.record('test.one');
  await audit.record('test.two');
  const { rows } = await pool.query('SELECT seq, entry_hash FROM audit_log ORDER BY seq');
  const stream = rows[0].entry_hash;

  // A faithful anchor of the current head verifies.
  await pool.query("INSERT INTO audit_anchors (stream_id, seq, head_hash, commit_status) VALUES ($1,$2,$3,'committed')",
    [stream, rows[1].seq, rows[1].entry_hash]);
  let v = await verifyAnchors();
  assert.equal(v.ok, true);
  assert.equal(v.anchors[0].db_match, true);

  // An anchor whose hash differs from the row now at that seq is a mismatch.
  await pool.query("INSERT INTO audit_anchors (stream_id, seq, head_hash, commit_status) VALUES ($1,$2,$3,'committed')",
    [stream, rows[0].seq, H('f')]);
  v = await verifyAnchors();
  assert.equal(v.ok, false);
  assert.equal(v.anchors.find((x) => x.seq === Number(rows[0].seq)).db_match, false);
});

test('anchor endpoints: admin + auditor may read and trigger; others are refused', async () => {
  const user = await createUserAndLogin(base, { role: 'contributor', email: 'u@example.com' });
  const auditor = await createUserAndLogin(base, { role: 'auditor', email: 'aud@example.com' });
  assert.equal((await api(base, 'GET', '/admin/audit/anchors', { token: user.token })).status, 403);
  assert.equal((await api(base, 'POST', '/admin/audit/anchor', { token: user.token })).status, 403);
  const list = await api(base, 'GET', '/admin/audit/anchors', { token: auditor.token });
  assert.equal(list.status, 200);
  assert.equal(list.body.chain_intact, true);
  const trig = await api(base, 'POST', '/admin/audit/anchor', { token: auditor.token });
  assert.equal(trig.status, 200);
  assert.equal(trig.body.reason, 'fabric_disabled');
});
