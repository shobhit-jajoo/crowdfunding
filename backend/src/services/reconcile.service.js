// Financial reconciliation: proves the three independent views of the money agree.
//   1. ledger_entries    — append-only, hash-chained record of every capture
//   2. donations         — operational rows with status = captured
//   3. campaigns.raised_amount — the running total shown to donors
// and for money OUT (Phase 7): ledger 'funds_released' entries == confirmed fund_releases, and a campaign
// never has more released than raised.
// Plus integrity of both hash chains (ledger + audit log). Any discrepancy is audited + alerted.
// Run on demand (GET /api/admin/reconcile) or on a schedule (npm run reconcile).
import { query } from '../db/pool.js';
import * as audit from './audit.service.js';

export async function reconcile({ actorId = null } = {}) {
  const ledgerChain = await audit.verifyHashChain('ledger_entries', 'ft_ledger_payload');
  const auditChain = await audit.verifyChain();

  const { rows: campaigns } = await query(`
    SELECT c.id, c.title, c.raised_amount::bigint AS raised,
           coalesce(l.total, 0)::bigint AS ledger_total,
           coalesce(d.total, 0)::bigint AS donations_total,
           coalesce(d.n, 0)::int AS donations_count,
           coalesce(l.n, 0)::int AS ledger_count
    FROM campaigns c
    -- net captured donations per the ledger: captures minus refunds (a refunded donation nets to zero)
    LEFT JOIN (SELECT campaign_id, sum(amount) total,
                      count(*) FILTER (WHERE entry_type = 'donation_captured') - count(*) FILTER (WHERE entry_type = 'donation_refunded') AS n
               FROM ledger_entries WHERE entry_type <> 'funds_released' GROUP BY campaign_id) l ON l.campaign_id = c.id
    LEFT JOIN (SELECT campaign_id, sum(amount) total, count(*) n FROM donations WHERE status = 'captured' GROUP BY campaign_id) d ON d.campaign_id = c.id
    WHERE c.raised_amount <> 0 OR l.total IS NOT NULL OR d.total IS NOT NULL`);

  const mismatches = campaigns
    .filter((c) => c.raised !== c.ledger_total || c.raised !== c.donations_total || c.ledger_count !== c.donations_count)
    .map((c) => ({
      campaign_id: c.id,
      title: c.title,
      raised_paise: Number(c.raised),
      ledger_paise: Number(c.ledger_total),
      donations_paise: Number(c.donations_total),
      ledger_entries: c.ledger_count,
      captured_donations: c.donations_count,
    }));

  // Money out: ledger release entries vs confirmed releases (count + amount), and released <= raised.
  const { rows: outflows } = await query(`
    SELECT c.id, c.title, c.raised_amount::bigint AS raised,
           coalesce(l.total, 0)::bigint AS ledger_released, coalesce(l.n, 0)::int AS ledger_n,
           coalesce(r.total, 0)::bigint AS releases_total, coalesce(r.n, 0)::int AS releases_n
    FROM campaigns c
    LEFT JOIN (SELECT campaign_id, -sum(amount) total, count(*) n FROM ledger_entries
               WHERE entry_type = 'funds_released' GROUP BY campaign_id) l ON l.campaign_id = c.id
    LEFT JOIN (SELECT campaign_id, sum(amount) total, count(*) n FROM fund_releases
               WHERE status = 'confirmed' GROUP BY campaign_id) r ON r.campaign_id = c.id
    WHERE l.total IS NOT NULL OR r.total IS NOT NULL`);
  const releaseMismatches = outflows
    .filter((c) => c.ledger_released !== c.releases_total || c.ledger_n !== c.releases_n || c.releases_total > c.raised)
    .map((c) => ({
      campaign_id: c.id,
      title: c.title,
      raised_paise: Number(c.raised),
      ledger_released_paise: Number(c.ledger_released),
      confirmed_releases_paise: Number(c.releases_total),
      over_released: Number(c.releases_total) > Number(c.raised),
    }));

  const ok = ledgerChain.ok && auditChain.ok && mismatches.length === 0 && releaseMismatches.length === 0;
  const report = {
    ok,
    checked_at: new Date().toISOString(),
    campaigns_checked: campaigns.length,
    ledger_chain: ledgerChain,
    audit_chain: auditChain,
    mismatches,
    release_mismatches: releaseMismatches,
  };
  await audit.record(ok ? 'ledger.reconcile_ok' : 'ledger.reconcile_failed', {
    actorId,
    metadata: { campaigns: campaigns.length, mismatches: mismatches.length, releaseMismatches: releaseMismatches.length, ledgerChainOk: ledgerChain.ok, auditChainOk: auditChain.ok },
  });
  if (!auditChain.ok) await audit.record('audit.chain_broken', { metadata: { brokenAtSeq: auditChain.brokenAtSeq } });
  return report;
}
