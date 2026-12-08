import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { startServer, api, resetDb, createUserAndLogin, pool } from './helpers.js';

let server, base, origin;
before(() => { ({ server, base } = startServer()); origin = base.replace(/\/api$/, ''); });
after(async () => {
  await new Promise((r) => server.close(r));
  await pool.end();
  fs.rmSync(process.env.MEDIA_LOCAL_DIR, { recursive: true, force: true });
});

const CAMPAIGN = {
  title: 'Clean water for Barmer villages',
  summary: 'Rainwater harvesting tanks for three desert villages in western Rajasthan.',
  description: 'Families walk kilometres for water each day; tanks store monsoon rain for the dry months. '.repeat(2),
  category: 'community',
  goal_amount: 300000,
  deadline: new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10),
};

// A real JPEG carrying EXIF incl. GPS coordinates (what a phone photo would leak).
async function jpegWithGps(w = 1200, h = 800, color = { r: 30, g: 120, b: 200 }) {
  return sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .jpeg()
    .withExif({ IFD0: { Make: 'PhoneCo', Model: 'X1' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '25/1 45/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '71/1 23/1 0/1' } })
    .toBuffer();
}

async function uploadImg(campaignId, token, buffer, { filename = 'photo.jpg', type = 'image/jpeg', alt = 'Village tank' } = {}) {
  const form = new FormData();
  form.append('alt_text', alt);
  form.append('image', new Blob([buffer], { type }), filename);
  const res = await fetch(`${base}/campaigns/${campaignId}/images`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

let creator, other, donor, admin, campaign;
beforeEach(async () => {
  await resetDb();
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'img-creator@example.com' });
  other = await createUserAndLogin(base, { role: 'campaign_creator', email: 'img-other@example.com' });
  donor = await createUserAndLogin(base, { role: 'contributor', email: 'img-donor@example.com' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'img-admin@example.com' });
  campaign = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
});

test('owner upload → 3 WebP variants, EXIF/GPS stripped, cover set, served with immutable caching', async () => {
  const r = await uploadImg(campaign.id, creator.token, await jpegWithGps());
  assert.equal(r.status, 201);
  assert.deepEqual(Object.keys(r.body.image.srcset), ['400', '800', '1600']);
  assert.equal(r.body.image.alt_text, 'Village tank');

  const res = await fetch(`${origin}${r.body.image.srcset[800]}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/webp');
  assert.match(res.headers.get('cache-control'), /immutable/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 800);
  assert.equal(meta.exif, undefined, 'EXIF (incl. GPS) removed');

  const c = (await api(base, 'GET', `/campaigns/${campaign.id}`, { token: creator.token })).body.campaign;
  assert.equal(c.cover_image_url, r.body.image.srcset[800]);
});

test('rejects non-images, disguised files, tiny images, duplicates and oversize uploads', async () => {
  assert.equal((await uploadImg(campaign.id, creator.token, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), { filename: 'x.svg', type: 'image/svg+xml' })).status, 400);
  assert.equal((await uploadImg(campaign.id, creator.token, Buffer.from('MZ\x90\x00 not really a jpeg'), { filename: 'evil.jpg' })).status, 400, 'extension/MIME are not trusted');
  const gif = await sharp({ create: { width: 400, height: 400, channels: 3, background: 'red' } }).gif().toBuffer();
  assert.equal((await uploadImg(campaign.id, creator.token, gif, { filename: 'a.gif', type: 'image/gif' })).status, 400, 'format allow-list');
  assert.equal((await uploadImg(campaign.id, creator.token, await jpegWithGps(100, 100))).status, 400, 'too small');
  const img = await jpegWithGps();
  assert.equal((await uploadImg(campaign.id, creator.token, img)).status, 201);
  assert.equal((await uploadImg(campaign.id, creator.token, img)).status, 409, 'duplicate');
  const huge = Buffer.alloc(9 * 1024 * 1024, 0xff);
  assert.equal((await uploadImg(campaign.id, creator.token, huge)).status, 413);
});

test('authorization: only the owner uploads; only while draft/rejected; admin can moderate', async () => {
  const img = await jpegWithGps();
  assert.equal((await uploadImg(campaign.id, null, img)).status, 401);
  assert.equal((await uploadImg(campaign.id, donor.token, img)).status, 403);
  assert.equal((await uploadImg(campaign.id, other.token, img)).status, 403, 'another creator cannot add to my campaign');
  const mine = (await uploadImg(campaign.id, creator.token, img)).body.image;

  // draft images are private
  assert.equal((await api(base, 'GET', `/campaigns/${campaign.id}/images`)).status, 404);
  assert.equal((await api(base, 'GET', `/campaigns/${campaign.id}/images`, { token: admin.token })).status, 200, 'reviewer can see them');

  await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${campaign.id}/approve`, { token: admin.token });
  assert.equal((await api(base, 'GET', `/campaigns/${campaign.id}/images`)).body.images.length, 1, 'public once approved');
  assert.equal((await uploadImg(campaign.id, creator.token, await jpegWithGps(900, 900, { r: 9, g: 9, b: 9 }))).status, 409, 'approved content is frozen');
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/images/${mine.id}`, { token: creator.token })).status, 409);
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/images/${mine.id}`, { token: admin.token })).status, 204, 'admin moderation');
  const { rows } = await pool.query("SELECT count(*)::int n FROM audit_log WHERE action='campaign.image_moderated'");
  assert.equal(rows[0].n, 1);
  assert.equal((await fetch(`${origin}${mine.srcset[400]}`)).status, 404, 'files deleted from storage');
});

test('IDOR: an image id from another campaign cannot be deleted through mine', async () => {
  const theirs = (await api(base, 'POST', '/campaigns', { token: other.token, body: CAMPAIGN })).body.campaign;
  const theirImg = (await uploadImg(theirs.id, other.token, await jpegWithGps())).body.image;
  assert.equal((await api(base, 'DELETE', `/campaigns/${campaign.id}/images/${theirImg.id}`, { token: creator.token })).status, 404);
  assert.equal((await api(base, 'GET', `/campaigns/${theirs.id}/images`, { token: other.token })).body.images.length, 1);
});

test('reorder changes the cover; captions are length-limited; per-campaign cap enforced', async () => {
  const ids = [];
  for (let i = 0; i < 6; i++) {
    ids.push((await uploadImg(campaign.id, creator.token, await jpegWithGps(600 + i, 600, { r: i * 30, g: 50, b: 90 }))).body.image.id);
  }
  assert.equal((await uploadImg(campaign.id, creator.token, await jpegWithGps(700, 700, { r: 1, g: 2, b: 3 }))).status, 409, 'max 6');
  const reordered = await api(base, 'PATCH', `/campaigns/${campaign.id}/images`, { token: creator.token, body: { order: [...ids].reverse() } });
  assert.equal(reordered.status, 200);
  assert.equal(reordered.body.images[0].id, ids[5]);
  const c = (await api(base, 'GET', `/campaigns/${campaign.id}`, { token: creator.token })).body.campaign;
  assert.equal(c.cover_image_url, reordered.body.images[0].srcset[800]);
  assert.equal((await api(base, 'PATCH', `/campaigns/${campaign.id}/images`, { token: creator.token, body: { order: ids.slice(1) } })).status, 400);
  assert.equal((await api(base, 'PATCH', `/campaigns/${campaign.id}/images`, { token: creator.token, body: { captions: { [ids[0]]: 'x'.repeat(201) } } })).status, 400);
});

test('media path traversal and non-media keys are not served', async () => {
  for (const p of ['/media/../.env', '/media/..%2f..%2f.env', '/media/campaigns/../../package.json']) {
    const r = await fetch(`${origin}${p}`);
    assert.notEqual(r.status, 200, p);
  }
  assert.ok(!fs.existsSync(path.join(process.env.MEDIA_LOCAL_DIR, '.env')));
});
