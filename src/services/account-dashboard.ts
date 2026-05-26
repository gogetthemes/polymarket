import { existsSync, readFileSync } from 'fs';
import db from '../db/database';
import { env } from '../config/env';
import { getAccountStats } from '../core/pnl-engine';
import { getAnyStrategyForAccount } from '../core/strategy-engine';
import { TRADE_REALIZED_PNL_EXPR, TRADE_PNL_JOIN } from '../db/trade-queries';
import { getAllAccounts } from './wallet-service';

const HEARTBEAT_PATH = env.HEARTBEAT_PATH;

export interface BotRuntimeInfo {
    copytrade_active: boolean;
    copytrade_last_seen: string | null;
    copytrade_seconds_ago: number | null;
    copytrade_started_at: string | null;
}

export function readBotRuntime(): BotRuntimeInfo {
    try {
        if (!existsSync(HEARTBEAT_PATH)) {
            return { copytrade_active: false, copytrade_last_seen: null, copytrade_seconds_ago: null, copytrade_started_at: null };
        }
        const data = JSON.parse(readFileSync(HEARTBEAT_PATH, 'utf-8')) as { ts: number; started_at?: number };
        const secondsAgo = Math.round((Date.now() - data.ts) / 1000);
        return {
            copytrade_active: secondsAgo < 120,
            copytrade_last_seen: new Date(data.ts).toISOString(),
            copytrade_seconds_ago: secondsAgo,
            copytrade_started_at: data.started_at ? new Date(data.started_at).toISOString() : null,
        };
    } catch {
        return { copytrade_active: false, copytrade_last_seen: null, copytrade_seconds_ago: null, copytrade_started_at: null };
    }
}

export interface AccountDashboardCard {
    id: string;
    name: string;
    mode: string;
    is_active: boolean;
    balance: number;
    initial_balance: number;
    total_pnl: number;
    win_rate: number;
    open_trades: number;
    win_trades: number;
    loss_trades: number;
    closed_trades: number;
    total_trades: number;
    avg_entry_coefficient: number | null;
    strategy_name: string;
    account_created_at: string;
    bot_active: boolean;
    bot_uptime_seconds: number | null;
}

export function getAccountsDashboardSummary(): AccountDashboardCard[] {
    const bot = readBotRuntime();
    const uptimeSeconds = bot.copytrade_started_at
        ? Math.max(0, Math.floor((Date.now() - new Date(bot.copytrade_started_at).getTime()) / 1000))
        : null;

    return getAllAccounts().map(acc => {
        const stats = getAccountStats(acc.id);
        const strategy = getAnyStrategyForAccount(acc.id);

        const coefRow = db.prepare(`
            SELECT AVG(COALESCE(entry_coefficient, CASE WHEN price > 0 THEN 1.0/price END)) as avg_coef
            FROM trades WHERE account_id = ? AND side = 'BUY'
        `).get(acc.id) as { avg_coef: number | null };

        const winCount = db.prepare("SELECT COUNT(*) as c FROM trades WHERE account_id = ? AND status = 'WIN'").get(acc.id) as { c: number };
        const lossCount = db.prepare("SELECT COUNT(*) as c FROM trades WHERE account_id = ? AND status = 'LOSS'").get(acc.id) as { c: number };

        return {
            id: acc.id,
            name: acc.name,
            mode: acc.mode,
            is_active: acc.is_active,
            balance: Math.round(acc.current_balance * 100) / 100,
            initial_balance: acc.initial_balance,
            total_pnl: stats.total_pnl,
            win_rate: stats.win_rate,
            open_trades: stats.open_trades ?? 0,
            win_trades: winCount.c ?? 0,
            loss_trades: lossCount.c ?? 0,
            closed_trades: stats.closed_trades ?? 0,
            total_trades: stats.total_trades,
            avg_entry_coefficient: coefRow.avg_coef != null ? Math.round(coefRow.avg_coef * 100) / 100 : null,
            strategy_name: strategy?.name ?? '—',
            account_created_at: acc.created_at,
            bot_active: bot.copytrade_active,
            bot_uptime_seconds: uptimeSeconds,
        };
    });
}

export function getAggregateStats() {
    const accounts = db.prepare('SELECT * FROM accounts').all() as Array<{
        id: string; mode: string; current_balance: number; initial_balance: number; is_active: number;
    }>;

    const totalBalance = accounts.reduce((sum, a) => sum + a.current_balance, 0);
    const totalInitialBalance = accounts.reduce((sum, a) => sum + a.initial_balance, 0);

    const trades = db.prepare('SELECT status, notional_value FROM trades').all() as Array<{ status: string; notional_value: number }>;

    const totalTrades = trades.length;
    const totalVolume = trades.reduce((sum, t) => sum + t.notional_value, 0);
    const openTrades = trades.filter(t => ['OPEN', 'RECEIVED', 'EXECUTED'].includes(t.status)).length;
    const winTrades = trades.filter(t => t.status === 'WIN').length;
    const lossTrades = trades.filter(t => t.status === 'LOSS').length;
    const drawTrades = trades.filter(t => t.status === 'DRAW').length;
    const closedTrades = trades.filter(t => ['CLOSED', 'WIN', 'LOSS', 'DRAW'].includes(t.status));

    const pnlTrades = db.prepare(`
        SELECT ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl, t.status
        FROM trades t
        ${TRADE_PNL_JOIN}
        WHERE t.status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW')
    `).all() as Array<{ realized_pnl: number | null; status: string }>;

    const totalPnl = pnlTrades.reduce((sum, t) => sum + (t.realized_pnl ?? 0), 0);
    const closedCount = closedTrades.length;
    const winners = pnlTrades.filter(t => (t.realized_pnl ?? 0) > 0).length;
    const winRate = closedCount > 0 ? (winners / closedCount) * 100 : 0;
    const roi = totalInitialBalance > 0 ? ((totalPnl / totalInitialBalance) * 100) : 0;

    return {
        total_accounts: accounts.length,
        active_accounts: accounts.filter(a => a.is_active === 1).length,
        total_balance: Math.round(totalBalance * 100) / 100,
        total_initial_balance: Math.round(totalInitialBalance * 100) / 100,
        total_trades: totalTrades,
        total_volume: Math.round(totalVolume * 100) / 100,
        open_trades: openTrades,
        closed_trades: closedCount,
        win_trades: winTrades,
        loss_trades: lossTrades,
        draw_trades: drawTrades,
        total_pnl: Math.round(totalPnl * 100) / 100,
        win_rate: Math.round(winRate * 10) / 10,
        roi: Math.round(roi * 10) / 10,
    };
}
