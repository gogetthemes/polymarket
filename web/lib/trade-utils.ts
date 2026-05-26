import type { Trade } from './types';

/** Normalize API/SQLite row so the table never crashes on nulls or string numbers */
export function normalizeTrade(row: Record<string, unknown>): Trade {
    const price = Number(row.price ?? 0);
    const size = Number(row.size ?? 0);
    const notional = Number(row.notional_value ?? 0);
    const realized = row.realized_pnl != null ? Number(row.realized_pnl) : undefined;
    const entryCoef = row.entry_coefficient != null
        ? Number(row.entry_coefficient)
        : (price > 0 ? 1 / price : undefined);

    return {
        id: String(row.id ?? ''),
        account_id: String(row.account_id ?? ''),
        source_wallet: String(row.source_wallet ?? ''),
        asset: String(row.asset ?? ''),
        condition_id: row.condition_id != null ? String(row.condition_id) : undefined,
        market_slug: row.market_slug != null ? String(row.market_slug) : undefined,
        market: String(row.market ?? ''),
        outcome: String(row.outcome ?? ''),
        side: (String(row.side ?? 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY') as Trade['side'],
        price: Number.isFinite(price) ? price : 0,
        size: Number.isFinite(size) ? size : 0,
        notional_value: Number.isFinite(notional) ? notional : 0,
        status: String(row.status ?? 'OPEN') as Trade['status'],
        entry_time: String(row.entry_time ?? new Date().toISOString()),
        exit_time: row.exit_time != null ? String(row.exit_time) : undefined,
        end_date: row.end_date != null ? String(row.end_date) : undefined,
        tx_hash: row.tx_hash != null ? String(row.tx_hash) : undefined,
        mode: (String(row.mode ?? 'paper') === 'real' ? 'real' : 'paper') as Trade['mode'],
        exit_price: row.exit_price != null ? Number(row.exit_price) : undefined,
        entry_coefficient: entryCoef !== undefined && Number.isFinite(entryCoef) ? entryCoef : undefined,
        realized_pnl: realized !== undefined && Number.isFinite(realized) ? realized : undefined,
    };
}

export function normalizeTrades(rows: unknown): Trade[] {
    if (!Array.isArray(rows)) return [];
    return rows.map(r => normalizeTrade(r as Record<string, unknown>));
}
