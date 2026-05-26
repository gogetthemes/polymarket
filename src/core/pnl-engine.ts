import db from '../db/database';
import { v4 as uuidv4 } from 'uuid';
import { TRADE_PNL_JOIN, TRADE_REALIZED_PNL_EXPR } from '../db/trade-queries';
import type { AccountStats, DailyPnl, OverallStats, Trade } from '../db/types';

export function recordPnl(
    accountId: string,
    tradeId: string,
    realizedPnl: number,
    unrealizedPnl: number
): void {
    db.prepare(
        'INSERT INTO pnl_history (id, account_id, trade_id, realized_pnl, unrealized_pnl, timestamp) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(uuidv4(), accountId, tradeId, realizedPnl, unrealizedPnl, new Date().toISOString());
}

export function calculateTradePnl(trade: Trade, exitPrice: number): number {
    if (trade.side === 'BUY') {
        return (exitPrice - trade.price) * trade.size;
    }
    return (trade.price - exitPrice) * trade.size;
}

export function calculateRoi(pnl: number, investedCapital: number): number {
    if (investedCapital <= 0) return 0;
    return (pnl / investedCapital) * 100;
}

export function getAccountStats(accountId: string): AccountStats {
    const closedTrades = db.prepare(
        "SELECT * FROM trades WHERE account_id = ? AND status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW')"
    ).all(accountId) as Trade[];

    let winningTrades = 0;
    let losingTrades = 0;
    let realizedPnl = 0;
    let investedCapital = 0;

    for (const trade of closedTrades) {
        const exitPrice = trade.exit_price ?? 0;
        const pnl = calculateTradePnl(trade, exitPrice);
        realizedPnl += pnl;
        investedCapital += trade.notional_value;
        if (pnl > 0) winningTrades++;
        else if (pnl < 0) losingTrades++;
    }

    const openTrades = db.prepare(
        "SELECT * FROM trades WHERE account_id = ? AND status IN ('OPEN', 'RECEIVED', 'EXECUTED')"
    ).all(accountId) as Trade[];

    let unrealizedPnl = 0;
    for (const trade of openTrades) {
        unrealizedPnl += calculateTradePnl(trade, trade.exit_price ?? trade.price);
    }

    const coefRow = db.prepare(`
        SELECT AVG(COALESCE(entry_coefficient, CASE WHEN price > 0 THEN 1.0/price END)) as avg_coef
        FROM trades WHERE account_id = ? AND side = 'BUY'
    `).get(accountId) as { avg_coef: number | null };

    const totalRow = db.prepare('SELECT COUNT(*) as c FROM trades WHERE account_id = ?').get(accountId) as { c: number };
    const totalTrades = totalRow.c ?? 0;
    const closedCount = closedTrades.length;
    const openCount = openTrades.length;
    const winRate = closedCount > 0 ? (winningTrades / closedCount) * 100 : 0;
    const totalPnl = realizedPnl + unrealizedPnl;
    const roi = calculateRoi(totalPnl, investedCapital);

    return {
        account_id: accountId,
        total_trades: totalTrades,
        open_trades: openCount,
        closed_trades: closedCount,
        winning_trades: winningTrades,
        losing_trades: losingTrades,
        win_rate: Math.round(winRate * 100) / 100,
        total_pnl: Math.round(totalPnl * 10000) / 10000,
        realized_pnl: Math.round(realizedPnl * 10000) / 10000,
        unrealized_pnl: Math.round(unrealizedPnl * 10000) / 10000,
        roi: Math.round(roi * 100) / 100,
        invested_capital: Math.round(investedCapital * 10000) / 10000,
        avg_entry_coefficient: coefRow.avg_coef != null ? Math.round(coefRow.avg_coef * 100) / 100 : null,
    };
}

export function getDailyPnl(accountId: string, days = 30): DailyPnl[] {
    const rows = db.prepare(`
        SELECT
            DATE(timestamp) as date,
            SUM(realized_pnl) as realized_pnl,
            SUM(unrealized_pnl) as unrealized_pnl,
            SUM(realized_pnl + unrealized_pnl) as total_pnl
        FROM pnl_history
        JOIN (
            SELECT trade_id, MAX(rowid) AS max_rowid
            FROM pnl_history
            GROUP BY trade_id
        ) latest ON latest.max_rowid = pnl_history.rowid
        WHERE account_id = ?
          AND timestamp >= DATE('now', '-' || ? || ' days')
        GROUP BY DATE(timestamp)
        ORDER BY date ASC
    `).all(accountId, days) as DailyPnl[];

    return rows;
}

export function getWeeklyPnl(accountId: string): DailyPnl[] {
    const rows = db.prepare(`
        SELECT
            STRFTIME('%Y-W%W', timestamp) as date,
            SUM(realized_pnl) as realized_pnl,
            SUM(unrealized_pnl) as unrealized_pnl,
            SUM(realized_pnl + unrealized_pnl) as total_pnl
        FROM pnl_history
        JOIN (
            SELECT trade_id, MAX(rowid) AS max_rowid
            FROM pnl_history
            GROUP BY trade_id
        ) latest ON latest.max_rowid = pnl_history.rowid
        WHERE account_id = ?
          AND timestamp >= DATE('now', '-90 days')
        GROUP BY STRFTIME('%Y-W%W', timestamp)
        ORDER BY date ASC
    `).all(accountId) as DailyPnl[];

    return rows;
}

export function getMonthlyPnl(accountId: string): DailyPnl[] {
    const rows = db.prepare(`
        SELECT
            STRFTIME('%Y-%m', timestamp) as date,
            SUM(realized_pnl) as realized_pnl,
            SUM(unrealized_pnl) as unrealized_pnl,
            SUM(realized_pnl + unrealized_pnl) as total_pnl
        FROM pnl_history
        JOIN (
            SELECT trade_id, MAX(rowid) AS max_rowid
            FROM pnl_history
            GROUP BY trade_id
        ) latest ON latest.max_rowid = pnl_history.rowid
        WHERE account_id = ?
        GROUP BY STRFTIME('%Y-%m', timestamp)
        ORDER BY date ASC
    `).all(accountId) as DailyPnl[];

    return rows;
}

export function getPnlBySourceWallet(accountId: string): Array<{ source_wallet: string; total_pnl: number; trade_count: number }> {
    return db.prepare(`
        SELECT
            t.source_wallet,
            SUM(COALESCE(${TRADE_REALIZED_PNL_EXPR}, 0) + COALESCE(p.unrealized_pnl, 0)) as total_pnl,
            COUNT(DISTINCT t.id) as trade_count
        FROM trades t
        ${TRADE_PNL_JOIN}
        WHERE t.account_id = ?
        GROUP BY t.source_wallet
        ORDER BY total_pnl DESC
    `).all(accountId) as Array<{ source_wallet: string; total_pnl: number; trade_count: number }>;
}

export function getOverallStats(): OverallStats {
    const accounts = db.prepare('SELECT * FROM accounts').all() as Array<{
        id: string; mode: string; current_balance: number; is_active: number;
    }>;

    let totalRealBalance = 0;
    let totalPaperBalance = 0;
    let activeAccounts = 0;

    for (const acc of accounts) {
        if (acc.mode === 'real') totalRealBalance += acc.current_balance;
        else totalPaperBalance += acc.current_balance;
        if (acc.is_active) activeAccounts++;
    }

    const pnlRow = db.prepare(`
        SELECT SUM(COALESCE(${TRADE_REALIZED_PNL_EXPR}, 0) + COALESCE(p.unrealized_pnl, 0)) as total
        FROM trades t
        ${TRADE_PNL_JOIN}
    `).get() as { total: number | null };

    const tradeStats = db.prepare(`
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status IN ('OPEN', 'RECEIVED', 'EXECUTED') THEN 1 ELSE 0 END) as open_count,
            SUM(CASE WHEN status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW') THEN 1 ELSE 0 END) as closed_count,
            SUM(CASE WHEN status = 'WIN' THEN 1 ELSE 0 END) as win_count,
            SUM(CASE WHEN status = 'LOSS' THEN 1 ELSE 0 END) as loss_count,
            SUM(CASE WHEN status = 'DRAW' THEN 1 ELSE 0 END) as draw_count
        FROM trades
    `).get() as {
        total: number; open_count: number; closed_count: number;
        win_count: number; loss_count: number; draw_count: number;
    };

    const closedTrades = db.prepare(`
        SELECT t.status, ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl
        FROM trades t
        ${TRADE_PNL_JOIN}
        WHERE t.status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW')
    `).all() as Array<{ realized_pnl: number | null; status: string }>;

    const winners = closedTrades.filter(t => t.status === 'WIN' || (t.status === 'CLOSED' && (t.realized_pnl ?? 0) > 0)).length;
    const winRate = closedTrades.length > 0 ? (winners / closedTrades.length) * 100 : 0;

    return {
        total_real_balance: Math.round(totalRealBalance * 100) / 100,
        total_paper_balance: Math.round(totalPaperBalance * 100) / 100,
        total_pnl: Math.round((pnlRow.total ?? 0) * 10000) / 10000,
        active_accounts: activeAccounts,
        total_accounts: accounts.length,
        win_rate: Math.round(winRate * 100) / 100,
        total_trades: tradeStats.total ?? 0,
        open_trades: tradeStats.open_count ?? 0,
        closed_trades: tradeStats.closed_count ?? 0,
        win_trades: tradeStats.win_count ?? 0,
        loss_trades: tradeStats.loss_count ?? 0,
        draw_trades: tradeStats.draw_count ?? 0,
    };
}
