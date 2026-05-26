import db from '../db/database';
import { fetchMarket } from './market-resolver';

export interface OpenTradesDiagnostic {
    status_counts: Array<{ status: string; count: number }>;
    open_total: number;
    open_missing_condition_id: number;
    open_missing_slug: number;
    open_older_than_7d: number;
    open_older_than_30d: number;
    gamma_sample_size: number;
    gamma_resolved_count: number;
    gamma_unresolved_count: number;
    gamma_fetch_failed: number;
    likely_stuck_open: number;
    explanation: string;
    samples: Array<{
        id: string;
        market: string;
        entry_time: string;
        condition_id: string | null;
        gamma_resolved: boolean | null;
        gamma_closed: boolean | null;
    }>;
}

export function getStatusCounts(): Array<{ status: string; count: number }> {
    return db.prepare('SELECT status, COUNT(*) as count FROM trades GROUP BY status').all() as Array<{
        status: string;
        count: number;
    }>;
}

export async function analyzeOpenTrades(sampleLimit = 40): Promise<OpenTradesDiagnostic> {
    const status_counts = getStatusCounts();
    const open_total = (db.prepare("SELECT COUNT(*) as c FROM trades WHERE status = 'OPEN'").get() as { c: number }).c;
    const open_missing_condition_id = (db.prepare(
        "SELECT COUNT(*) as c FROM trades WHERE status = 'OPEN' AND (condition_id IS NULL OR condition_id = '')"
    ).get() as { c: number }).c;
    const open_missing_slug = (db.prepare(
        "SELECT COUNT(*) as c FROM trades WHERE status = 'OPEN' AND (market_slug IS NULL OR market_slug = '')"
    ).get() as { c: number }).c;
    const open_older_than_7d = (db.prepare(
        "SELECT COUNT(*) as c FROM trades WHERE status = 'OPEN' AND entry_time < datetime('now', '-7 days')"
    ).get() as { c: number }).c;
    const open_older_than_30d = (db.prepare(
        "SELECT COUNT(*) as c FROM trades WHERE status = 'OPEN' AND entry_time < datetime('now', '-30 days')"
    ).get() as { c: number }).c;

    const uniqueConditions = db.prepare(`
        SELECT condition_id, MAX(market_slug) as market_slug, MAX(asset) as asset,
               MAX(market) as market, MIN(entry_time) as entry_time
        FROM trades WHERE status = 'OPEN' AND condition_id IS NOT NULL AND condition_id != ''
        GROUP BY condition_id
        ORDER BY entry_time ASC
        LIMIT ?
    `).all(sampleLimit) as Array<{
        condition_id: string;
        market_slug: string | null;
        asset: string | null;
        market: string;
        entry_time: string;
    }>;

    let gamma_resolved_count = 0;
    let gamma_unresolved_count = 0;
    let gamma_fetch_failed = 0;
    const samples: OpenTradesDiagnostic['samples'] = [];

    for (const row of uniqueConditions) {
        let gamma_resolved: boolean | null = null;
        let gamma_closed: boolean | null = null;
        try {
            const m = await fetchMarket(row.condition_id, {
                slug: row.market_slug ?? undefined,
                sampleTokenId: row.asset ?? undefined,
            });
            if (!m) {
                gamma_fetch_failed += 1;
            } else {
                gamma_resolved = m.resolved;
                gamma_closed = m.closed;
                if (m.resolved) gamma_resolved_count += 1;
                else gamma_unresolved_count += 1;
            }
        } catch {
            gamma_fetch_failed += 1;
        }

        const tradeId = (db.prepare(
            'SELECT id FROM trades WHERE condition_id = ? AND status = ? LIMIT 1'
        ).get(row.condition_id, 'OPEN') as { id: string } | undefined)?.id ?? '';

        samples.push({
            id: tradeId,
            market: row.market,
            entry_time: row.entry_time,
            condition_id: row.condition_id,
            gamma_resolved,
            gamma_closed,
        });

        await new Promise(r => setTimeout(r, 80));
    }

    const likely_stuck_open = gamma_resolved_count;

    let explanation: string;
    if (open_total === 0) {
        explanation = 'No OPEN trades in database.';
    } else if (likely_stuck_open > 0) {
        explanation =
            `${likely_stuck_open} of ${uniqueConditions.length} sampled markets are already resolved in Gamma but still OPEN in DB — resolver bug or resolver not running. ` +
            `Restart copytrade + dashboard and POST /api/market/resolve.`;
    } else if (gamma_unresolved_count > 0 && open_older_than_7d < open_total * 0.5) {
        explanation =
            'Most OPEN markets are still unresolved on Polymarket (normal for active sports). WIN/LOSS will appear after market settlement.';
    } else if (open_missing_condition_id > open_total * 0.2) {
        explanation =
            'Many OPEN trades lack condition_id — resolver cannot settle them reliably. Check activity API / copytrade logs.';
    } else {
        explanation =
            'OPEN trades are mostly waiting for market resolution or target SELL (CLOSED). Run resolver or wait for Gamma resolved=true.';
    }

    return {
        status_counts,
        open_total,
        open_missing_condition_id,
        open_missing_slug,
        open_older_than_7d,
        open_older_than_30d,
        gamma_sample_size: uniqueConditions.length,
        gamma_resolved_count,
        gamma_unresolved_count,
        gamma_fetch_failed,
        likely_stuck_open,
        explanation,
        samples,
    };
}
