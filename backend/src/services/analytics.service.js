// Read-only analytics for the charts. Everything is computed from the operational tables at request
// time (no separate store to drift), in whole days on Indian Standard Time, amounts in rupees.
// Nothing here identifies a donor: only sums and counts leave this module.
import { query } from '../db/pool.js';
import { getCampaign } from './campaign.service.js';

const TZ = 'Asia/Kolkata';
const rupees = (paise) => Number(paise || 0) / 100;
const MAX_DAYS = 366;

/** Daily funding history of one campaign: cumulative raised (net of refunds) and cumulative released. */
export async function campaignHistory(campaignId, requester) {
  const c = await getCampaign(campaignId, requester); // same visibility rule as the campaign page (404 otherwise)
  const { rows: [range] } = await query(
    `SELECT greatest((created_at AT TIME ZONE $2)::date, (now() AT TIME ZONE $2)::date - ($3::int - 1)) AS start,
            (now() AT TIME ZONE $2)::date AS finish
       FROM campaigns WHERE id = $1`,
    [c.id, TZ, MAX_DAYS],
  );
  const { rows } = await query(
    `WITH days AS (SELECT generate_series($3::date, $4::date, interval '1 day')::date AS day),
          don AS (SELECT (captured_at AT TIME ZONE $2)::date AS day, sum(amount) AS amt, count(*) AS n
                    FROM donations WHERE campaign_id = $1 AND status = 'captured' GROUP BY 1),
          rel AS (SELECT (confirmed_at AT TIME ZONE $2)::date AS day, sum(amount) AS amt
                    FROM fund_releases WHERE campaign_id = $1 AND status = 'confirmed' GROUP BY 1)
     SELECT days.day::text AS day,
            coalesce(don.n, 0)::int AS donations,
            (SELECT coalesce(sum(amt), 0) FROM don d2 WHERE d2.day <= days.day) AS raised_cum,
            (SELECT coalesce(sum(amt), 0) FROM rel r2 WHERE r2.day <= days.day) AS released_cum
       FROM days LEFT JOIN don ON don.day = days.day
      ORDER BY days.day`,
    [c.id, TZ, range.start, range.finish],
  );
  return {
    campaign_id: c.id,
    goal: c.goal_amount,
    timezone: TZ,
    points: rows.map((r) => ({
      date: r.day,
      donations: r.donations,
      raised: rupees(r.raised_cum),
      released: rupees(r.released_cum),
    })),
  };
}

/** Platform overview for administrators and auditors over the last `days` days. */
export async function platformOverview(days = 30) {
  const n = Math.min(Math.max(Number.parseInt(days, 10) || 30, 7), 365);
  const params = [TZ, n];
  const since = `(now() AT TIME ZONE $1)::date - ($2::int - 1)`;
  const [totals, daily, categories, statuses] = await Promise.all([
    query(
      `SELECT
         (SELECT coalesce(sum(amount), 0) FROM donations WHERE status = 'captured' AND (captured_at AT TIME ZONE $1)::date >= ${since}) AS raised,
         (SELECT count(*) FROM donations WHERE status = 'captured' AND (captured_at AT TIME ZONE $1)::date >= ${since})::int AS donations,
         (SELECT count(DISTINCT donor_id) FROM donations WHERE status = 'captured' AND donor_id IS NOT NULL AND (captured_at AT TIME ZONE $1)::date >= ${since})::int AS donors,
         (SELECT coalesce(sum(amount), 0) FROM fund_releases WHERE status = 'confirmed' AND (confirmed_at AT TIME ZONE $1)::date >= ${since}) AS released,
         (SELECT coalesce(sum(amount), 0) FROM donations WHERE status = 'refunded' AND (refunded_at AT TIME ZONE $1)::date >= ${since}) AS refunded,
         (SELECT count(*) FROM donations WHERE status = 'refunded' AND (refunded_at AT TIME ZONE $1)::date >= ${since})::int AS refunds`,
      params,
    ),
    query(
      `WITH days AS (SELECT generate_series(${since}, (now() AT TIME ZONE $1)::date, interval '1 day')::date AS day)
       SELECT days.day::text AS day, coalesce(sum(d.amount), 0) AS amount, count(d.id)::int AS donations
         FROM days LEFT JOIN donations d ON d.status = 'captured' AND (d.captured_at AT TIME ZONE $1)::date = days.day
        GROUP BY days.day ORDER BY days.day`,
      params,
    ),
    query(
      `SELECT c.category, coalesce(sum(d.amount), 0) AS amount, count(d.id)::int AS donations
         FROM donations d JOIN campaigns c ON c.id = d.campaign_id
        WHERE d.status = 'captured' AND (d.captured_at AT TIME ZONE $1)::date >= ${since}
        GROUP BY c.category ORDER BY amount DESC`,
      params,
    ),
    query('SELECT status, count(*)::int AS count FROM campaigns GROUP BY status ORDER BY status'),
  ]);
  const t = totals.rows[0];
  return {
    days: n,
    timezone: TZ,
    totals: {
      raised: rupees(t.raised), donations: t.donations, donors: t.donors,
      released: rupees(t.released), refunded: rupees(t.refunded), refunds: t.refunds,
    },
    daily: daily.rows.map((r) => ({ date: r.day, amount: rupees(r.amount), donations: r.donations })),
    by_category: categories.rows.map((r) => ({ category: r.category, amount: rupees(r.amount), donations: r.donations })),
    campaigns_by_status: statuses.rows,
  };
}
