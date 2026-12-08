import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, api, resetDb, createUserAndLogin, pool } from './helpers.js';
import { encryptDocument, decryptDocument, sniffType } from '../src/utils/docCrypto.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => {
  await new Promise((r) => server.close(r));
  await pool.end();
  fs.rmSync(process.env.DOCS_LOCAL_DIR, { recursive: true, force: true });
});

const CAMPAIGN = {
  title: 'Dialysis support for Meera',
  summary: 'Three months of dialysis sessions for a schoolteacher in Pune.',
  description: 'Meera needs dialysis twice a week while she waits for a transplant match. '.repeat(2),
  category: 'medical',
  goal_amount: 180000,
  deadline: new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10),
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function uploadDoc(campaignId, token, buf, { filename = 'Meera_hospital_estimate.pdf', label = 'Hospital cost estimate', doc_type = 'estimate', type = 'application/pdf' } = {}) {
  const form = new FormData();
  form.append('label', label);
  form.append('doc_type', doc_type);
  form.append('file', new Blob([buf], { type }), filename);
  const res = await fetch(`${base}/campaigns/${campaignId}/documents`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

let creator, other, donor, admin, auditor, campaign;
beforeEach(async () => {
  await resetDb();
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'doc-creator@example.com' });
  other = await createUserAndLogin(base, { role: 'campaign_creator', email: 'doc-other@example.com' });
  donor = await createUserAndLogin(base, { role: 'contributor', email: 'doc-donor@example.com' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'doc-admin@example.com' });
  auditor = await createUserAndLogin(base, { role: 'auditor', email: 'doc-auditor@example.com' });
  campaign = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
});

test('envelope encryption round-trips and detects tampering / swapped blobs / wrong key context', () => {
  const id = crypto.randomUUID();
  const enc = encryptDocument(id, PDF);
  assert.equal(enc.sha256, sha(PDF));
  assert.ok(!enc.blob.includes(Buffer.from('%PDF')), 'ciphertext does not contain plaintext');
  const row = { id, sha256_hex: enc.sha256, enc_iv_hex: enc.ivHex, enc_tag_hex: enc.tagHex, wrapped_key: enc.wrappedKey };
  assert.deepEqual(decryptDocument(row, enc.blob), PDF);
  const flipped = Buffer.from(enc.blob); flipped[3] ^= 0x01;
  assert.throws(() => decryptDocument(row, flipped), 'bit-flip detected');
  assert.throws(() => decryptDocument({ ...row, id: crypto.randomUUID() }, enc.blob), 'blob bound to its document id');
  assert.throws(() => decryptDocument({ ...row, sha256_hex: 'a'.repeat(64) }, enc.blob), 'bound to its hash');
  assert.equal(sniffType(Buffer.from('MZ\x90\x00')), null);
});

test('upload: stored encrypted on disk, hash recorded, original name hidden from the public', async () => {
  const r = await uploadDoc(campaign.id, creator.token, PDF);
  assert.equal(r.status, 201);
  assert.equal(r.body.document.sha256, sha(PDF));
  assert.equal(r.body.document.mime_type, 'application/pdf');
  assert.equal(r.body.document.chain.status, 'pending');

  const { rows } = await pool.query('SELECT storage_key, is_encrypted, wrapped_key FROM documents WHERE id=$1', [r.body.document.id]);
  assert.equal(rows[0].is_encrypted, true);
  assert.ok(rows[0].wrapped_key.startsWith('v1:'));
  const onDisk = fs.readFileSync(path.join(process.env.DOCS_LOCAL_DIR, rows[0].storage_key));
  assert.ok(!onDisk.includes(Buffer.from('%PDF')), 'file at rest is ciphertext');
  assert.notEqual(sha(onDisk), sha(PDF));

  await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${campaign.id}/approve`, { token: admin.token });
  const pub = await api(base, 'GET', `/campaigns/${campaign.id}/documents`);
  assert.equal(pub.body.documents.length, 1);
  assert.equal(pub.body.documents[0].original_name, undefined, 'file name (may contain PII) not public');
  assert.equal(pub.body.documents[0].label, 'Hospital cost estimate');
});

test('rejects disguised/unsupported files, duplicates, oversize, and enforces the per-campaign cap', async () => {
  assert.equal((await uploadDoc(campaign.id, creator.token, Buffer.from('MZ\x90 evil'), { filename: 'bill.pdf' })).status, 400, 'magic bytes, not extension');
  assert.equal((await uploadDoc(campaign.id, creator.token, Buffer.from('<html><script>x</script></html>'), { filename: 'a.html', type: 'text/html' })).status, 400);
  assert.equal((await uploadDoc(campaign.id, creator.token, PDF, { label: 'x' })).status, 400, 'label required');
  assert.equal((await uploadDoc(campaign.id, creator.token, PDF)).status, 201);
  assert.equal((await uploadDoc(campaign.id, creator.token, PDF)).status, 409, 'duplicate');
  assert.equal((await uploadDoc(campaign.id, creator.token, Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(11 * 1024 * 1024)]))).status, 413);
  for (let i = 0; i < 9; i++) assert.equal((await uploadDoc(campaign.id, creator.token, Buffer.from(`%PDF-1.4\n% unique ${i}\n`))).status, 201);
  assert.equal((await uploadDoc(campaign.id, creator.token, Buffer.from('%PDF-1.4\n% eleventh\n'))).status, 409, 'max 10');
});

test('authorization: upload owner-only; download owner/admin/auditor only, decrypted + audited; frozen after approval', async () => {
  assert.equal((await uploadDoc(campaign.id, other.token, PDF)).status, 403);
  assert.equal((await uploadDoc(campaign.id, donor.token, PDF)).status, 403);
  assert.equal((await uploadDoc(campaign.id, null, PDF)).status, 401);
  const doc = (await uploadDoc(campaign.id, creator.token, PDF)).body.document;
  const dl = (token) => fetch(`${base}/campaigns/${campaign.id}/documents/${doc.id}/download`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  for (const t of [creator.token, admin.token, auditor.token]) {
    const r = await dl(t);
    assert.equal(r.status, 200);
    const body = Buffer.from(await r.arrayBuffer());
    assert.deepEqual(body, PDF, 'decrypted original bytes');
    assert.equal(r.headers.get('x-content-sha256'), sha(PDF));
    assert.match(r.headers.get('content-disposition'), /^attachment;/);
    assert.match(r.headers.get('content-security-policy'), /sandbox/);
  }
  for (const t of [donor.token, other.token]) assert.equal((await dl(t)).status, 404);
  assert.equal((await dl(null)).status, 401);
  const { rows } = await pool.query("SELECT count(*)::int n FROM audit_log WHERE action='document.downloaded'");
  assert.equal(rows[0].n, 3);

  // draft documents are private
  assert.equal((await api(base, 'GET', `/campaigns/${campaign.id}/documents`)).status, 404);
  await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  assert.equal((await uploadDoc(campaign.id, creator.token, Buffer.from('%PDF-1.4 late'))).status, 409);
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/documents/${doc.id}`, { token: creator.token })).status, 409);
});

test('tampered ciphertext at rest is refused at download time and raises an alert', async () => {
  const doc = (await uploadDoc(campaign.id, creator.token, PDF)).body.document;
  const { rows } = await pool.query('SELECT storage_key FROM documents WHERE id=$1', [doc.id]);
  const p = path.join(process.env.DOCS_LOCAL_DIR, rows[0].storage_key);
  const blob = fs.readFileSync(p); blob[0] ^= 0xff; fs.writeFileSync(p, blob);
  const r = await fetch(`${base}/campaigns/${campaign.id}/documents/${doc.id}/download`, { headers: { Authorization: `Bearer ${admin.token}` } });
  assert.equal(r.status, 500);
  const a = await pool.query("SELECT count(*)::int n FROM audit_log WHERE action='document.integrity_failed'");
  assert.equal(a.rows[0].n, 1);
});

test('public verification by hash: finds documents of public campaigns only; IDOR-safe deletes', async () => {
  const doc = (await uploadDoc(campaign.id, creator.token, PDF)).body.document;
  const hash = sha(PDF);
  assert.equal((await api(base, 'GET', `/verify/sha256/${hash}`)).body.found, false, 'draft evidence not revealed');
  await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${campaign.id}/approve`, { token: admin.token });
  const v = await api(base, 'GET', `/verify/sha256/${hash.toUpperCase()}`);
  assert.equal(v.status, 200);
  assert.equal(v.body.found, true);
  assert.equal(v.body.matches[0].campaign.id, campaign.id);
  assert.equal(v.body.matches[0].verified_on_chain, false, 'never claims on-chain without a live ledger read');
  assert.equal((await api(base, 'GET', `/verify/sha256/${'0'.repeat(64)}`)).body.found, false);
  assert.equal((await api(base, 'GET', '/verify/sha256/not-a-hash')).status, 400);

  const theirs = (await api(base, 'POST', '/campaigns', { token: other.token, body: CAMPAIGN })).body.campaign;
  const theirDoc = (await uploadDoc(theirs.id, other.token, Buffer.from('%PDF-1.4 theirs'))).body.document;
  assert.equal((await api(base, 'DELETE', `/campaigns/${theirs.id}/documents/${theirDoc.id}`, { token: creator.token })).status, 403);
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/documents/${theirDoc.id}`, { token: creator.token })).status, 409, 'campaign is approved');
  assert.ok(doc.id);
});
