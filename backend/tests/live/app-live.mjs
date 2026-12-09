// LIVE end-to-end: HTTP API -> PostgreSQL (fundtrace_test) -> Fabric three-org network.
// Proves the backend signs each fact as the right organization, verification is tamper-evident, and
// the Auditor org's audit-log anchors catch a rewritten audit log.
// Run on WINDOWS from backend/ (Postgres is on Windows; WSL must be awake): node tests/live/app-live.mjs
import '../setup.js';

process.env.FABRIC_ENABLED = 'true'; // setup.js disables Fabric for the offline suite
process.env.FABRIC_CHANNEL = 'fundtrace';
process.env.AUDIT_ANCHOR_INTERVAL_MINUTES = '0';
const { startServer, api, resetDb, createUserAndLogin, pool } = await import('../helpers.js');
const fabric = await import('../../src/fabric/fabricService.js');
const anchors = await import('../../src/services/auditAnchor.service.js');
const audit = await import('../../src/services/audit.service.js');

let fail = 0;
const check = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} — ${m}`); if (!c) fail++; };
const { server, base } = startServer();

try {
  // Streams left on the ledger by earlier runs of THIS database (each resetDb starts a new one).
  const scope = await anchors.auditScope();
  const earlier = (await fabric.getAuditStreams()).filter((s) => s.metadata.scope === scope).map((s) => s.metadata.streamId);

  await resetDb();
  const creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'creator@live.test' });
  const admin = await createUserAndLogin(base, { role: 'administrator', email: 'admin@live.test' });
  const auditor = await createUserAndLogin(base, { role: 'auditor', email: 'auditor@live.test' });

  console.log('\n— campaign approval is signed by the Campaign Verification org');
  const create = await api(base, 'POST', '/campaigns', { token: creator.token, body: {
    title: 'Live clean water project', summary: 'Install a water filtration unit for a village.',
    description: 'A real integration-test campaign anchored on Fabric. '.repeat(2),
    category: 'community', goal_amount: 300000,
    deadline: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10),
  } });
  const id = create.body.campaign.id;
  await api(base, 'POST', `/campaigns/${id}/submit`, { token: creator.token });
  const appr = await api(base, 'POST', `/campaigns/${id}/approve`, { token: admin.token });
  check(appr.status === 200 && appr.body.campaign.status === 'active', 'admin approved -> active');
  const rec = (await api(base, 'GET', `/campaigns/${id}/chain`)).body.record;
  check(rec?.commit_status === 'committed', `committed on channel fundtrace (block ${rec?.block_number})`);
  check(rec?.signed_by_org === 'VerificationMSP', `signed_by_org = ${rec?.signed_by_org}`);
  const onchain = await fabric.readCampaign(id);
  check(onchain.submitterMsp === 'VerificationMSP', 'the LEDGER itself records VerificationMSP as the submitter');

  const ver = await api(base, 'GET', `/campaigns/${id}/verify`);
  check(ver.body.verified === true, `verify -> verified (${ver.body.message})`);
  await pool.query('UPDATE campaigns SET goal_amount = goal_amount + 100 WHERE id=$1', [id]);
  check((await api(base, 'GET', `/campaigns/${id}/verify`)).body.verified === false, 'DB tampering -> verification FAILS');
  await pool.query('UPDATE campaigns SET goal_amount = goal_amount - 100 WHERE id=$1', [id]);
  check((await api(base, 'GET', `/campaigns/${id}/verify`)).body.verified === true, 'restored -> verifies again');

  console.log('\n— audit-log head anchored by the Independent Auditor org');
  const trig = await api(base, 'POST', '/admin/audit/anchor', { token: auditor.token });
  check(trig.status === 200 && trig.body.anchored === true, `auditor triggered an anchor (seq ${trig.body.anchor?.seq})`);
  check(trig.body.anchor?.signed_by_org === 'AuditorMSP', `signed_by_org = ${trig.body.anchor?.signed_by_org}`);
  const again = await anchors.anchorAuditHead();
  check(again.anchored === true && again.anchor.seq > trig.body.anchor.seq, 'next run anchors the newer head (the manual-anchor audit entry)');

  let v = await anchors.verifyAnchors({ acknowledgedStreams: earlier });
  check(v.ok && v.ledger_checked && v.anchors.every((a) => a.db_match && a.on_chain_match), `verify: chain intact, ${v.anchors.length} anchors match DB + ledger`);
  const http = await api(base, 'GET', '/admin/audit/anchors', { token: auditor.token });
  check(http.status === 200 && http.body.ledger_latest?.signed_by_org === 'AuditorMSP', 'GET /admin/audit/anchors reads the ledger (latest signed by AuditorMSP)');

  console.log('\n— attack: a DB superuser rewrites the WHOLE audit log consistently (new genesis)');
  const oldStream = v.db_head.streamId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica'); // bypass append-only triggers
    await client.query('TRUNCATE audit_log RESTART IDENTITY');
    await client.query('COMMIT');
  } finally { client.release(); }
  await audit.record('auth.login', { metadata: { note: 'forged history' } }); // fresh, self-consistent chain
  v = await anchors.verifyAnchors({ acknowledgedStreams: earlier });
  check(v.chain_intact === true, 'the rewritten chain is internally consistent (DB-only checks would pass)');
  check(v.ok === false && v.stream_reset_detected && v.unexplained_streams.some((s) => s.stream_id === oldStream),
    'but the ledger still holds the old stream -> verification FAILS (reset detected)');
  check(v.unexplained_streams.find((s) => s.stream_id === oldStream)?.last_seq === again.anchor.seq,
    `   and shows how far the genuine log had been anchored (seq ${again.anchor.seq})`);
} catch (e) {
  console.error('ERROR', e);
  fail++;
} finally {
  await new Promise((r) => server.close(r));
  fabric.reset();
  await pool.end().catch(() => {});
}
console.log(fail === 0 ? '\n✅ APP LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
