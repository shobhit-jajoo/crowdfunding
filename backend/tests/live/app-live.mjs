// LIVE end-to-end: HTTP API -> PostgreSQL (fundtrace_test) -> Fabric three-org network.
// Proves the backend signs each fact as the right organization, verification is tamper-evident, the
// milestone -> decision -> transfer -> completion flow lands on the ledger in order, the explorer's
// independently recomputed block hashes agree with the peers, and the Auditor org's audit-log anchors
// catch a rewritten audit log.
// Run on WINDOWS from backend/ (Postgres is on Windows; WSL must be awake): node tests/live/app-live.mjs
import '../setup.js';

process.env.FABRIC_ENABLED = 'true'; // setup.js disables Fabric for the offline suite
process.env.FABRIC_CHANNEL = 'fundtrace';
process.env.AUDIT_ANCHOR_INTERVAL_MINUTES = '0';
const { startServer, api, resetDb, createUserAndLogin, pool, TEST_PASSWORD, nextCode } = await import('../helpers.js');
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

  console.log('\n— milestones: Platform registers, Verification decides, two admins release, the ledger keeps order');
  const admin2 = await createUserAndLogin(base, { role: 'administrator', email: 'admin2@live.test' });
  const stepUp = async (u) => {
    await pool.query('UPDATE users SET mfa_last_step = NULL WHERE id = $1', [u.user.id]);
    return (await api(base, 'POST', '/auth/reauth', { token: u.token, body: { password: TEST_PASSWORD, code: nextCode(u.secret) } })).status === 200;
  };
  const mc = (await api(base, 'POST', '/campaigns', { token: creator.token, body: {
    title: 'Live school library build', summary: 'Shelves and books for a rural school library.',
    description: 'Milestone-based integration campaign anchored on Fabric. '.repeat(2),
    category: 'education', goal_amount: 50000,
    deadline: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10),
  } })).body.campaign;
  const ms = (await api(base, 'POST', `/campaigns/${mc.id}/milestones`, { token: creator.token, body: { title: 'Build and stock the library', target_amount: 50000 } })).body.milestone;
  await api(base, 'POST', `/campaigns/${mc.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${mc.id}/approve`, { token: admin.token });
  const { rows: [don] } = await pool.query("INSERT INTO donations (campaign_id, amount, status, captured_at) VALUES ($1, 5000000, 'captured', now()) RETURNING id", [mc.id]);
  await pool.query("INSERT INTO ledger_entries (entry_type, campaign_id, donation_id, amount) VALUES ('donation_captured', $1, $2, 5000000)", [mc.id, don.id]);
  await pool.query('UPDATE campaigns SET raised_amount = 5000000 WHERE id = $1', [mc.id]);

  const form = new FormData();
  form.append('label', 'Carpenter invoice for shelves');
  form.append('doc_type', 'invoice');
  form.append('file', new Blob([Buffer.from(`%PDF-1.4\n% live ${Date.now()}\n%%EOF\n`)], { type: 'application/pdf' }), 'invoice.pdf');
  const ev = await fetch(`${base}/campaigns/${mc.id}/milestones/${ms.id}/evidence`, { method: 'POST', headers: { Authorization: `Bearer ${creator.token}` }, body: form });
  check(ev.status === 201, 'creator attached evidence (hash anchored by PlatformMSP)');
  const sub = await api(base, 'POST', `/campaigns/${mc.id}/milestones/${ms.id}/submit`, { token: creator.token, body: { note: 'Shelves built and 300 books catalogued.' } });
  check(sub.body.milestone?.chain.submission?.status === 'committed' && sub.body.milestone.chain.submission.signed_by_org === 'PlatformMSP',
    `submission committed, signed by ${sub.body.milestone?.chain.submission?.signed_by_org}`);
  const dec = await api(base, 'POST', `/campaigns/${mc.id}/milestones/${ms.id}/review`, { token: admin.token, body: { decision: 'approved', comment: 'Photos and invoice match.' } });
  check(dec.body.milestone?.chain.decision?.status === 'committed' && dec.body.milestone.chain.decision.signed_by_org === 'VerificationMSP',
    `approval committed, signed by ${dec.body.milestone?.chain.decision?.signed_by_org}`);
  check(await stepUp(admin), 'maker re-authenticated');
  const reqd = await api(base, 'POST', `/campaigns/${mc.id}/milestones/${ms.id}/release`, { token: admin.token, body: { amount: 50000, method: 'bank_transfer', reference: 'UTR-LIVE-000123' } });
  check(reqd.status === 201, 'maker recorded the payout reference');
  check((await api(base, 'POST', `/admin/releases/${reqd.body.release?.id}/confirm`, { token: admin.token })).status === 403, 'maker cannot confirm their own release');
  check(await stepUp(admin2), 'checker re-authenticated');
  const conf = await api(base, 'POST', `/admin/releases/${reqd.body.release?.id}/confirm`, { token: admin2.token });
  check(conf.status === 200, 'a second administrator confirmed');
  const after = (await api(base, 'GET', `/campaigns/${mc.id}/milestones`)).body.milestones[0];
  check(after.chain.transfer?.status === 'committed' && after.chain.transfer.signed_by_org === 'PlatformMSP', `transfer reference committed, signed by ${after.chain.transfer?.signed_by_org}`);
  const { rows: [compl] } = await pool.query("SELECT commit_status, fabric_msp_id FROM blockchain_records WHERE campaign_id=$1 AND record_type='campaign_completed'", [mc.id]);
  check(compl?.commit_status === 'committed', 'campaign completion committed');
  const onTransfer = await fabric.readFundTransfer(reqd.body.release.id);
  check(onTransfer.metadata.amountPaise === 5000000 && !JSON.stringify(onTransfer).includes('UTR-LIVE'), 'ledger holds the amount + a hash, never the bank reference');

  console.log('\n— explorer: blocks decoded and hash-linked by the backend, matched against the peers');
  const sum = (await api(base, 'GET', '/explorer/summary')).body;
  check(sum.head_hash_matches === true, `recomputed head hash == peer's current block hash (height ${sum.height})`);
  const page = (await api(base, 'GET', '/explorer/blocks?limit=25')).body;
  check(page.blocks.length > 0 && page.blocks.every((b) => b.links_to_previous && b.data_hash_valid), `${page.blocks.length} newest blocks: every previous-hash link and data hash verifies`);
  const tx = (await api(base, 'GET', `/explorer/tx/${after.chain.transfer.tx_id}`)).body.transaction;
  check(tx?.function === 'RecordFundTransfer' && tx.submitter_msp === 'PlatformMSP' && tx.validation === 'VALID', `tx lookup: ${tx?.function} by ${tx?.submitter_msp}, ${tx?.validation}`);
  check((tx?.endorsed_by || []).length >= 2, `endorsed by ${tx?.endorsed_by?.join(' + ')} (2-of-3 policy)`);
  const missing = await api(base, 'GET', `/explorer/tx/${'ab'.repeat(32)}`);
  check(missing.status === 404, `an unknown transaction id -> ${missing.status} (not mistaken for an outage)`);
  check(tx?.fundtrace?.campaign_id === mc.id && tx.fundtrace.kind === 'fund_transfer_ref', 'tx is linked back to its public FundTrace record');
  const blk = (await api(base, 'GET', `/explorer/blocks/${after.chain.transfer.block_number}`)).body;
  check(blk.links_to_previous === true && blk.transactions.some((t) => t.tx_id === after.chain.transfer.tx_id), `block ${blk.number} detail contains the transfer`);
  const tl = (await api(base, 'GET', `/explorer/campaigns/${mc.id}/timeline`)).body;
  check(tl.events?.map((e) => e.record_type).join(',') === 'campaign_registered,milestone_submitted,milestone_approved,fund_transfer_ref,campaign_completed',
    `timeline from the ledger: ${tl.events?.map((e) => e.record_type).join(' > ')}`);
  const draft = (await api(base, 'POST', '/campaigns', { token: creator.token, body: { ...{ title: 'Hidden draft campaign', summary: 'Not yet public anywhere at all.', description: 'Drafts must not leak through the explorer. '.repeat(2), category: 'social', goal_amount: 1000, deadline: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10) } } })).body.campaign;
  check((await api(base, 'GET', `/explorer/campaigns/${draft.id}/timeline`)).status === 404, 'draft campaigns are not exposed by the explorer');

  console.log('\n— chain sync status');
  const st = (await api(base, 'GET', '/admin/chain/status', { token: auditor.token })).body;
  check(st.healthy && st.orgs.length === 3 && st.orgs.every((o) => o.ok), `all three organizations reachable (${st.orgs.map((o) => `${o.mspId} ${o.latencyMs ?? '?'}ms`).join(', ')})`);
  check(st.backlog.total === 0, 'nothing waiting: every record reached the ledger');
  const recon = (await api(base, 'GET', '/admin/reconcile', { token: auditor.token })).body;
  check(recon.release_mismatches?.length === 0 && recon.ledger_chain.ok, 'reconcile: money out matches the ledger');

  console.log('\n— outage: two organizations down -> the approval still stands, the sync worker commits it later');
  const { execFileSync } = await import('node:child_process');
  const wsl = (...a) => execFileSync('wsl', ['-d', 'Ubuntu', '--', 'docker', ...a], { stdio: 'pipe' }).toString();
  const sync = await import('../../src/services/chainSync.service.js');
  const oc = (await api(base, 'POST', '/campaigns', { token: creator.token, body: {
    title: 'Live outage-tolerance campaign', summary: 'Approved while the ledger is unreachable.',
    description: 'Proves pending ledger writes are retried after an outage. '.repeat(2),
    category: 'social', goal_amount: 20000, deadline: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
  } })).body.campaign;
  await api(base, 'POST', `/campaigns/${oc.id}/submit`, { token: creator.token });
  try {
    wsl('stop', 'peer0.verification.fundtrace.net', 'peer0.auditor.fundtrace.net');
    const ap = await api(base, 'POST', `/campaigns/${oc.id}/approve`, { token: admin.token });
    const outRec = (await api(base, 'GET', `/campaigns/${oc.id}/chain`)).body.record;
    check(ap.status === 200 && ap.body.campaign.status === 'active', 'approval accepted while only one org is up');
    check(outRec?.commit_status !== 'committed', `chain record waits as ${outRec?.commit_status}`);
    const down = (await api(base, 'GET', '/admin/chain/status', { token: auditor.token })).body;
    check(down.can_write === false && down.backlog.total >= 1, `status: can_write=false, backlog ${down.backlog.total}`);
  } finally {
    wsl('start', 'peer0.verification.fundtrace.net', 'peer0.auditor.fundtrace.net');
  }
  fabric.reset();
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    up = (await Promise.all(['verification', 'auditor'].map((o) => fabric.pingOrg(o)))).every((r) => r.ok);
    if (!up) await new Promise((r) => setTimeout(r, 2000));
  }
  check(up, 'peers back online');
  // make it due now (skip the 30 s grace and the backoff the failed attempt scheduled)
  await pool.query("UPDATE blockchain_records SET created_at = now() - interval '1 minute', next_attempt_at = NULL WHERE commit_status <> 'committed'");
  const pass = await sync.retryBacklog();
  check(pass.committed >= 1 && pass.failed === 0, `sync worker pass: ${JSON.stringify({ attempted: pass.attempted, committed: pass.committed, failed: pass.failed })}`);
  const healed = (await api(base, 'GET', `/campaigns/${oc.id}/chain`)).body.record;
  check(healed.commit_status === 'committed' && healed.signed_by_org === 'VerificationMSP', `now committed in block ${healed.block_number}, signed by ${healed.signed_by_org}`);
  check((await api(base, 'GET', `/campaigns/${oc.id}/verify`)).body.verified === true, 'and verifies against the ledger');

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
