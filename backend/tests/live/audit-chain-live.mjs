// LIVE: audit-log head anchors on the ledger (AuditorMSP via the backend client): monotonic per stream,
// rollback and fork rejected, idempotent retry. See ./_env.mjs for how to run.
import './_env.mjs';

const fabric = await import('../../src/fabric/fabricService.js');
const { createHash, randomUUID } = await import('node:crypto');

let fail = 0;
const check = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} — ${m}`); if (!c) fail++; };
const hex = (s) => createHash('sha256').update(String(s)).digest('hex');
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };

const stream = hex(`stream-${randomUUID()}`);
try {
  const a5 = await fabric.anchorAuditHead(stream, 5, hex('head-5'), { entries: 5 });
  check(a5.org === 'AuditorMSP', `seq 5 anchored, signed by ${a5.org} (block ${a5.blockNumber})`);
  const again = await fabric.anchorAuditHead(stream, 5, hex('head-5'), {});
  check(Boolean(again.txId), 'same seq + same hash -> idempotent (safe retry)');
  const fork = await rejects(fabric.anchorAuditHead(stream, 5, hex('forged-5'), {}));
  check(fork && /fork rejected/.test(JSON.stringify(fork.details ?? fork.message)), 'same seq, DIFFERENT hash -> fork rejected');
  const rollback = await rejects(fabric.anchorAuditHead(stream, 3, hex('head-3'), {}));
  check(rollback && /rollback rejected/.test(JSON.stringify(rollback.details ?? rollback.message)), 'lower seq -> rollback rejected');
  await fabric.anchorAuditHead(stream, 9, hex('head-9'), {});
  const latest = await fabric.getLatestAuditAnchor(stream);
  check(latest.metadata.seq === 9 && latest.metadata.previousSeq === 5, 'latest = seq 9 (previous 5)');
  const r5 = await fabric.readAuditAnchor(stream, 5);
  check(r5.payloadHash === hex('head-5') && r5.submitterMsp === 'AuditorMSP', 'seq 5 still readable with its original hash');
  const streams = await fabric.getAuditStreams();
  check(streams.some((s) => s.metadata.streamId === stream && s.metadata.seq === 9), 'GetAuditStreams lists the stream at its latest seq');
} catch (e) {
  console.error('ERROR', e.message, JSON.stringify(e.details ?? ''));
  fail++;
} finally {
  fabric.reset();
}
console.log(fail === 0 ? '\n✅ AUDIT CHAIN LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
