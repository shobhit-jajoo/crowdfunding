// Phase 6/7 (offline, Fabric disabled): milestone planning -> evidence -> submission -> review ->
// maker-checker fund release -> campaign completion, plus the ledger/reconcile/chain-record side effects.
import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, api, resetDb, createUserAndLogin, pool, TEST_PASSWORD, nextCode } from './helpers.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => {
  await new Promise((r) => server.close(r));
  await pool.end();
  fs.rmSync(process.env.DOCS_LOCAL_DIR, { recursive: true, force: true });
});

const CAMPAIGN = {
  title: 'Solar lamps for Kharkatta village',
  summary: 'Two hundred solar lamps so children can study after dark.',
  description: 'Kharkatta has no grid power after 6 pm. We will buy, ship and install lamps in phases. '.repeat(2),
  category: 'community',
  goal_amount: 100000,
  deadline: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10),
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

let creator, admin, admin2, auditor, donor, campaign;

async function stepUp(u) {
  await pool.query('UPDATE users SET mfa_last_step = NULL WHERE id = $1', [u.user.id]);
  const r = await api(base, 'POST', '/auth/reauth', { token: u.token, body: { password: TEST_PASSWORD, code: nextCode(u.secret) } });
  assert.equal(r.status, 200, `step-up failed: ${JSON.stringify(r.body)}`);
}

async function evidence(milestoneId, token = creator.token, label = 'Supplier invoice for lamps') {
  const form = new FormData();
  form.append('label', label);
  form.append('doc_type', 'invoice');
  form.append('file', new Blob([Buffer.concat([PDF, Buffer.from(`% ${label} ${Math.random()}\n`)])], { type: 'application/pdf' }), 'invoice.pdf');
  const res = await fetch(`${base}/campaigns/${campaign.id}/milestones/${milestoneId}/evidence`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** A real-looking captured donation: donation row + hash-chained ledger entry + raised total, kept consistent. */
async function donate(rupees) {
  const p = rupees * 100;
  const { rows: [d] } = await pool.query(
    "INSERT INTO donations (campaign_id, amount, status, captured_at) VALUES ($1, $2, 'captured', now()) RETURNING id", [campaign.id, p],
  );
  await pool.query("INSERT INTO ledger_entries (entry_type, campaign_id, donation_id, amount) VALUES ('donation_captured', $1, $2, $3)", [campaign.id, d.id, p]);
  await pool.query('UPDATE campaigns SET raised_amount = raised_amount + $2 WHERE id = $1', [campaign.id, p]);
}

const plan = (body, token = creator.token) => api(base, 'POST', `/campaigns/${campaign.id}/milestones`, { token, body });
const list = (token) => api(base, 'GET', `/campaigns/${campaign.id}/milestones`, { token });

async function liveCampaignWithTwoMilestones() {
  const m1 = (await plan({ title: 'Buy the first 100 lamps', target_amount: 40000 })).body.milestone;
  const m2 = (await plan({ title: 'Install and train', target_amount: 60000 })).body.milestone;
  assert.equal((await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token })).status, 200);
  assert.equal((await api(base, 'POST', `/campaigns/${campaign.id}/approve`, { token: admin.token })).status, 200);
  return { m1, m2 };
}

beforeEach(async () => {
  await resetDb();
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'ms-creator@example.com' });
  donor = await createUserAndLogin(base, { role: 'contributor', email: 'ms-donor@example.com' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'ms-admin@example.com' });
  admin2 = await createUserAndLogin(base, { role: 'administrator', email: 'ms-admin2@example.com' });
  auditor = await createUserAndLogin(base, { role: 'auditor', email: 'ms-auditor@example.com' });
  campaign = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
});

test('planning: only the creator, only in draft, targets capped by the goal and must add up to it on submit', async () => {
  assert.equal((await plan({ title: 'Buy lamps', target_amount: 40000 }, donor.token)).status, 403);
  const m1 = await plan({ title: 'Buy the first 100 lamps', target_amount: 40000 });
  assert.equal(m1.status, 201);
  assert.equal(m1.body.milestone.seq, 1);
  assert.equal((await plan({ title: 'Too much', target_amount: 60001 })).status, 400, 'over the goal');

  const short = await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  assert.equal(short.status, 400, 'targets (40k) must equal the goal (100k)');
  assert.match(short.body.error, /must match/);

  const m2 = (await plan({ title: 'Install and train', target_amount: 30000 })).body.milestone;
  const m3 = (await plan({ title: 'Spare batteries', target_amount: 30000 })).body.milestone;
  // removing the middle one closes the gap in the ordering
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/milestones/${m2.id}`, { token: creator.token })).status, 204);
  let l = (await list(creator.token)).body;
  assert.deepEqual(l.milestones.map((m) => [m.seq, m.id]), [[1, m1.body.milestone.id], [2, m3.id]]);
  assert.equal((await api(base, 'PATCH', `/campaigns/${campaign.id}/milestones/${m3.id}`, { token: creator.token, body: { target_amount: 60000 } })).status, 200);
  l = (await list(creator.token)).body;
  assert.equal(l.fully_planned, true);

  // drafts are private: the public cannot list their milestones
  assert.equal((await list()).status, 404);
  assert.equal((await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token })).status, 200);
  assert.equal((await plan({ title: 'Late addition', target_amount: 1 })).status, 409, 'plan is frozen once submitted');
});

test('submission: in order, evidence required, committed as a pending ledger record; reviewed by an administrator', async () => {
  const { m1, m2 } = await liveCampaignWithTwoMilestones();
  const submit = (id, body = { note: 'Bought 100 lamps from the supplier, invoice attached.' }, token = creator.token) =>
    api(base, 'POST', `/campaigns/${campaign.id}/milestones/${id}/submit`, { token, body });

  assert.equal((await evidence(m2.id)).status, 201);
  assert.equal((await submit(m2.id)).status, 409, 'milestone 2 cannot jump ahead of milestone 1');
  assert.equal((await submit(m1.id)).status, 400, 'no evidence yet');
  assert.equal((await evidence(m1.id, donor.token)).status, 403, 'only the creator uploads evidence');
  assert.equal((await evidence(m1.id)).status, 201);

  const s = await submit(m1.id);
  assert.equal(s.status, 200);
  assert.equal(s.body.milestone.status, 'submitted');
  assert.equal(s.body.milestone.chain.submission.status, 'pending', 'Fabric is off: recorded, waiting for the sync worker');
  const { rows: [rec] } = await pool.query("SELECT * FROM blockchain_records WHERE milestone_id=$1 AND record_type='milestone_submitted'", [m1.id]);
  assert.equal(rec.anchor_args.fn, 'RegisterMilestoneSubmission');
  assert.equal(rec.anchor_args.args[3], rec.payload_sha256, 'the ledger gets exactly the stored commitment');

  // evidence is now permanent
  const { rows: [doc] } = await pool.query('SELECT id FROM documents WHERE milestone_id=$1', [m1.id]);
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/documents/${doc.id}`, { token: creator.token })).status, 409);

  const queue = await api(base, 'GET', '/admin/milestones/queue', { token: auditor.token });
  assert.equal(queue.body.milestones.length, 1);

  const review = (body, token = admin.token) => api(base, 'POST', `/campaigns/${campaign.id}/milestones/${m1.id}/review`, { token, body });
  assert.equal((await review({ decision: 'approved' }, creator.token)).status, 403, 'creators cannot approve their own work');
  assert.equal((await review({ decision: 'approved' }, auditor.token)).status, 403, 'auditors are read-only');
  assert.equal((await review({ decision: 'rejected' })).status, 400, 'a rejection needs a reason');
  const rej = await review({ decision: 'rejected', comment: 'The invoice is not legible, please rescan.' });
  assert.equal(rej.status, 200);
  assert.equal(rej.body.milestone.status, 'rejected');

  assert.equal((await evidence(m1.id, creator.token, 'Rescanned invoice')).status, 201);
  const again = await submit(m1.id, { note: 'Rescanned invoice attached as requested.' });
  assert.equal(again.body.milestone.submission_count, 2);
  const ok = await review({ decision: 'approved', comment: 'Invoice matches the supplier quote.' });
  assert.equal(ok.body.milestone.status, 'approved');
  assert.equal(ok.body.milestone.chain.decision.record_type, 'milestone_approved');
  const { rows: dec } = await pool.query("SELECT anchor_args FROM blockchain_records WHERE milestone_id=$1 AND record_type='milestone_approved'", [m1.id]);
  assert.deepEqual(dec[0].anchor_args.args.slice(2, 4), ['2', 'approved'], 'decision is bound to submission #2');
});

test('fund release: step-up, caps, two different administrators, ledger + reconcile, completion', async () => {
  const { m1, m2 } = await liveCampaignWithTwoMilestones();
  await donate(70000);
  for (const m of [m1]) {
    await evidence(m.id);
    await api(base, 'POST', `/campaigns/${campaign.id}/milestones/${m.id}/submit`, { token: creator.token, body: { note: 'Bought 100 lamps, invoice attached.' } });
    await api(base, 'POST', `/campaigns/${campaign.id}/milestones/${m.id}/review`, { token: admin.token, body: { decision: 'approved' } });
  }
  const release = (id, body, token = admin.token) => api(base, 'POST', `/campaigns/${campaign.id}/milestones/${id}/release`, { token, body });
  const payout = { amount: 40000, method: 'bank_transfer', reference: 'UTR-SBIN0000123' };

  const noStep = await release(m1.id, payout);
  assert.equal(noStep.status, 403);
  assert.equal(noStep.body.details?.code, 'REAUTH_REQUIRED');
  await stepUp(admin);
  assert.equal((await release(m2.id, payout)).status, 409, 'milestone 2 is not approved');
  assert.equal((await release(m1.id, { ...payout, amount: 40001 })).status, 400, 'over the milestone target');
  assert.equal((await release(m1.id, { ...payout, reference: 'x' })).status, 400, 'bad reference');
  const req = await release(m1.id, payout);
  assert.equal(req.status, 201);
  assert.equal((await release(m1.id, payout)).status, 409, 'one live release per milestone');

  const rid = req.body.release.id;
  const confirm = (token) => api(base, 'POST', `/admin/releases/${rid}/confirm`, { token });
  assert.equal((await confirm(admin.token)).status, 403, 'the requester cannot confirm their own release');
  assert.equal((await confirm(auditor.token)).status, 403, 'auditors cannot confirm');
  assert.equal((await confirm(admin2.token)).status, 403, 'the checker needs a fresh re-authentication too');
  await stepUp(admin2);
  const done = await confirm(admin2.token);
  assert.equal(done.status, 200);
  assert.equal(done.body.release.status, 'confirmed');
  assert.equal((await api(base, 'POST', `/admin/releases/${rid}/cancel`, { token: admin.token })).status, 409, 'confirmed releases are final');

  // the database refuses edits to a confirmed release and a self-confirmed one
  await assert.rejects(pool.query("UPDATE fund_releases SET amount = 1 WHERE id=$1", [rid]));
  await assert.rejects(pool.query("UPDATE fund_releases SET confirmed_by = requested_by WHERE id=$1", [rid]));

  const { rows: ledger } = await pool.query("SELECT amount, release_id FROM ledger_entries WHERE entry_type='funds_released'");
  assert.deepEqual(ledger.map((l) => [Number(l.amount), l.release_id]), [[-4000000, rid]]);
  const { rows: tr } = await pool.query("SELECT anchor_args FROM blockchain_records WHERE release_id=$1 AND record_type='fund_transfer_ref'", [rid]);
  assert.equal(tr[0].anchor_args.fn, 'RecordFundTransfer');
  assert.ok(!JSON.stringify(tr[0].anchor_args).includes('SBIN0000123'), 'the payout reference itself never goes on chain');

  // public view: status + amount, never the bank reference or who acted
  const pub = (await list()).body.milestones[0];
  assert.equal(pub.status, 'released');
  assert.equal(pub.release.amount, 40000);
  assert.equal(pub.release.reference, undefined);
  assert.equal((await list(auditor.token)).body.milestones[0].release.reference, 'UTR-SBIN0000123');

  let rec = await api(base, 'GET', '/admin/reconcile', { token: auditor.token });
  assert.equal(rec.body.ok, true, JSON.stringify(rec.body));
  assert.deepEqual(rec.body.release_mismatches, []);

  // milestone 2: only 30k of donated money remains unreleased
  await evidence(m2.id);
  await api(base, 'POST', `/campaigns/${campaign.id}/milestones/${m2.id}/submit`, { token: creator.token, body: { note: 'Installed lamps in 40 homes.' } });
  await api(base, 'POST', `/campaigns/${campaign.id}/milestones/${m2.id}/review`, { token: admin2.token, body: { decision: 'approved' } });
  const over = await release(m2.id, { amount: 60000, method: 'upi', reference: 'UPI-4451239087' });
  assert.equal(over.status, 400);
  assert.match(over.body.error, /30000/);
  await donate(30000);
  const r2 = await release(m2.id, { amount: 60000, method: 'upi', reference: 'UPI-4451239087' });
  assert.equal(r2.status, 201);
  // a requested release can be withdrawn by an admin and requested again
  assert.equal((await api(base, 'POST', `/admin/releases/${r2.body.release.id}/cancel`, { token: admin2.token })).status, 200);
  const r3 = await release(m2.id, { amount: 60000, method: 'upi', reference: 'UPI-4451239088' });
  assert.equal((await api(base, 'GET', '/admin/releases/pending', { token: auditor.token })).body.releases.length, 1);
  assert.equal((await api(base, 'POST', `/admin/releases/${r3.body.release.id}/confirm`, { token: admin2.token })).status, 200);

  const c = (await api(base, 'GET', `/campaigns/${campaign.id}`)).body.campaign;
  assert.equal(c.status, 'completed', 'every milestone released -> campaign completed');
  const { rows: comp } = await pool.query("SELECT anchor_args FROM blockchain_records WHERE campaign_id=$1 AND record_type='campaign_completed'", [campaign.id]);
  assert.equal(comp.length, 1);
  assert.equal(comp[0].anchor_args.fn, 'RecordCampaignCompletion');

  rec = await api(base, 'GET', '/admin/reconcile', { token: auditor.token });
  assert.equal(rec.body.ok, true, JSON.stringify(rec.body));
  assert.equal(rec.body.ledger_chain.ok, true, 'release entries extend the hash chain');
});

test('reconcile flags a release with no matching ledger entry', async () => {
  const { m1 } = await liveCampaignWithTwoMilestones();
  await donate(40000);
  await pool.query("UPDATE milestones SET status='approved' WHERE id=$1", [m1.id]);
  // simulate a write that bypassed the service: a confirmed release with no ledger entry
  await pool.query(
    `INSERT INTO fund_releases (campaign_id, milestone_id, amount, method, reference, requested_by)
     VALUES ($1,$2,4000000,'upi','UPI-0000000001',$3)`, [campaign.id, m1.id, admin.user.id],
  );
  await pool.query("UPDATE fund_releases SET status='confirmed', confirmed_by=$1, confirmed_at=now()", [admin2.user.id]);
  const rec = await api(base, 'GET', '/admin/reconcile', { token: auditor.token });
  assert.equal(rec.body.ok, false);
  assert.equal(rec.body.release_mismatches.length, 1);
});

test('chain status, retry backoff and explorer behave honestly when Fabric is disabled', async () => {
  const { m1 } = await liveCampaignWithTwoMilestones();
  const st = await api(base, 'GET', '/admin/chain/status', { token: auditor.token });
  assert.equal(st.status, 200);
  assert.equal(st.body.enabled, false);
  assert.equal(st.body.healthy, false);
  assert.ok(st.body.backlog.total >= 1, 'the campaign approval is waiting as pending');
  assert.equal((await api(base, 'GET', '/admin/chain/status', { token: creator.token })).status, 403);
  assert.equal((await api(base, 'POST', '/admin/chain/retry', { token: auditor.token })).status, 403, 'auditors cannot trigger writes');
  assert.deepEqual((await api(base, 'POST', '/admin/chain/retry', { token: admin.token })).body, { skipped: 'fabric_disabled' });

  // backoff: each failure doubles the wait (2, 4, 8 ... capped at 60 minutes)
  const { markFailed } = await import('../src/models/chainRecord.model.js');
  const { rows: [r] } = await pool.query('SELECT id FROM blockchain_records LIMIT 1');
  const waits = [];
  for (let i = 0; i < 7; i++) {
    await markFailed(r.id, 'peer unreachable');
    const { rows: [x] } = await pool.query('SELECT attempts, extract(epoch FROM next_attempt_at - now()) AS s FROM blockchain_records WHERE id=$1', [r.id]);
    waits.push(Math.round(Number(x.s) / 60));
  }
  assert.deepEqual(waits, [2, 4, 8, 16, 32, 60, 60]);

  for (const p of ['/explorer/summary', '/explorer/blocks', '/explorer/blocks/0', `/explorer/campaigns/${campaign.id}/timeline`]) {
    assert.equal((await api(base, 'GET', p)).status, 503, p);
  }
  assert.equal((await api(base, 'GET', '/explorer/tx/not-a-tx')).status, 400);
  assert.equal((await api(base, 'GET', `/campaigns/${campaign.id}/milestones/${m1.id}/nope`)).status, 404);
});
