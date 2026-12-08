// Campaign data access. All queries parameterized. Amounts are paise in the DB.
import { query } from '../db/pool.js';

const BASE_SELECT = `
  c.id, c.creator_id, c.title, c.slug, c.summary, c.description, c.category,
  c.goal_amount, c.raised_amount, c.cover_image_url, c.status, c.deadline,
  c.approved_by, c.approved_at, c.rejection_reason, c.created_at, c.updated_at,
  u.full_name AS creator_name`;

export async function insertCampaign(c) {
  const { rows } = await query(
    `INSERT INTO campaigns (creator_id, title, slug, summary, description, category, goal_amount, deadline, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft')
     RETURNING id`,
    [c.creatorId, c.title, c.slug, c.summary, c.description, c.category, c.goalAmountPaise, c.deadline],
  );
  return getById(rows[0].id);
}

export async function getById(id) {
  const { rows } = await query(
    `SELECT ${BASE_SELECT} FROM campaigns c JOIN users u ON u.id = c.creator_id WHERE c.id = $1`,
    [id],
  );
  return rows[0] || null;
}

export async function slugExists(slug) {
  const { rows } = await query('SELECT 1 FROM campaigns WHERE slug = $1 LIMIT 1', [slug]);
  return rows.length > 0;
}

// Whitelisted dynamic update — column names are never taken from user input.
const UPDATABLE = {
  title: 'title', summary: 'summary', description: 'description',
  category: 'category', goalAmountPaise: 'goal_amount', deadline: 'deadline',
};
export async function updateCampaignFields(id, fields) {
  const sets = [];
  const vals = [];
  let i = 1;
  for (const [key, col] of Object.entries(UPDATABLE)) {
    if (fields[key] !== undefined) { sets.push(`${col} = $${i++}`); vals.push(fields[key]); }
  }
  if (sets.length === 0) return getById(id);
  vals.push(id);
  await query(`UPDATE campaigns SET ${sets.join(', ')} WHERE id = $${i}`, vals);
  return getById(id);
}

export async function setStatus(id, status, { approvedBy = null, rejectionReason = null } = {}) {
  await query(
    `UPDATE campaigns
     SET status = $2::campaign_status,
         approved_by = CASE WHEN $2::text IN ('active','approved') THEN $3::uuid ELSE approved_by END,
         approved_at = CASE WHEN $2::text IN ('active','approved') THEN now() ELSE approved_at END,
         rejection_reason = CASE WHEN $2::text = 'rejected' THEN $4 ELSE NULL END
     WHERE id = $1::uuid`,
    [id, status, approvedBy, rejectionReason],
  );
  return getById(id);
}

export async function listPublic({ category, q, limit, offset }) {
  const clauses = [`c.status IN ('active','approved','completed')`];
  const vals = [];
  let i = 1;
  if (category) { clauses.push(`c.category = $${i++}`); vals.push(category); }
  if (q) { clauses.push(`c.title ILIKE $${i++}`); vals.push(`%${q}%`); }
  vals.push(limit, offset);
  const { rows } = await query(
    `SELECT ${BASE_SELECT} FROM campaigns c JOIN users u ON u.id = c.creator_id
     WHERE ${clauses.join(' AND ')} ORDER BY c.created_at DESC LIMIT $${i++} OFFSET $${i}`,
    vals,
  );
  return rows;
}

export async function listByCreator(creatorId) {
  const { rows } = await query(
    `SELECT ${BASE_SELECT} FROM campaigns c JOIN users u ON u.id = c.creator_id
     WHERE c.creator_id = $1 ORDER BY c.created_at DESC`,
    [creatorId],
  );
  return rows;
}

export async function listByStatus(status) {
  const { rows } = await query(
    `SELECT ${BASE_SELECT} FROM campaigns c JOIN users u ON u.id = c.creator_id
     WHERE c.status = $1 ORDER BY c.created_at ASC`,
    [status],
  );
  return rows;
}
