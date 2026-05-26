import db from '../db/database';
import type { AccountMode } from '../db/types';

export interface ClearDataPreview {
    mode: AccountMode;
    accounts_count: number;
    trades_count: number;
    pending_count: number;
    pnl_count: number;
}

export interface ClearDataResult extends ClearDataPreview {
    accounts_reset: number;
}

function accountIdsForMode(mode: AccountMode): string[] {
    const rows = db.prepare('SELECT id FROM accounts WHERE mode = ?').all(mode) as Array<{ id: string }>;
    return rows.map(r => r.id);
}

export function previewClearData(mode: AccountMode): ClearDataPreview {
    const ids = accountIdsForMode(mode);
    if (ids.length === 0) {
        return { mode, accounts_count: 0, trades_count: 0, pending_count: 0, pnl_count: 0 };
    }
    const placeholders = ids.map(() => '?').join(',');
    const trades_count = (db.prepare(
        `SELECT COUNT(*) AS c FROM trades WHERE account_id IN (${placeholders})`
    ).get(...ids) as { c: number }).c;
    const pending_count = (db.prepare(
        `SELECT COUNT(*) AS c FROM pending_trades WHERE account_id IN (${placeholders})`
    ).get(...ids) as { c: number }).c;
    const pnl_count = (db.prepare(
        `SELECT COUNT(*) AS c FROM pnl_history WHERE account_id IN (${placeholders})`
    ).get(...ids) as { c: number }).c;
    return { mode, accounts_count: ids.length, trades_count, pending_count, pnl_count };
}

/** Remove all trades, pending queue, and PnL for accounts of the given mode; reset balances. Accounts and strategies are kept. */
export function clearDashboardDataByMode(mode: AccountMode): ClearDataResult {
    const preview = previewClearData(mode);
    const ids = accountIdsForMode(mode);

    if (ids.length === 0) {
        return { ...preview, accounts_reset: 0 };
    }

    const placeholders = ids.map(() => '?').join(',');

    const run = db.transaction(() => {
        db.prepare(`DELETE FROM pnl_history WHERE account_id IN (${placeholders})`).run(...ids);
        db.prepare(`DELETE FROM pending_trades WHERE account_id IN (${placeholders})`).run(...ids);
        db.prepare(`DELETE FROM trades WHERE account_id IN (${placeholders})`).run(...ids);
        const reset = db.prepare(
            'UPDATE accounts SET current_balance = initial_balance WHERE mode = ?'
        ).run(mode);
        return reset.changes;
    });

    const accounts_reset = run();
    console.log(
        `[Cleanup] Cleared ${mode}: ${preview.trades_count} trades, ${preview.pending_count} pending, ` +
        `${preview.pnl_count} pnl rows; reset ${accounts_reset} account balance(s)`
    );

    return { ...preview, accounts_reset };
}
