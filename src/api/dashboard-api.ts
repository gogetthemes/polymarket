import express, { Request, Response } from "express";
import cors from "cors";
import { createServer } from 'http';
import { existsSync, readFileSync } from 'fs';
import { initWebSocketServer, broadcastLog } from './websocket-server';
import accountsRouter from './routes/accounts';
import tradesRouter from './routes/trades';
import pnlRouter from './routes/pnl';
import strategyRouter from './routes/strategy';
import settingsRouter from './routes/settings';
import { getOverallStats } from '../core/pnl-engine';
import { getPaperPositions } from '../services/paper-trading';
import { getAllAccounts } from '../services/wallet-service';
import { startMarketResolver } from '../services/market-resolver';
import db, { DB_PATH } from '../db/database';
import { TRADE_REALIZED_PNL_EXPR, TRADE_PNL_JOIN } from '../db/trade-queries';
import { ensureDashboardAccounts } from '../services/wallet-service';
import { reloadWalletsFromDashboard, getTargetWallets } from '../copy-trade/core';
import { getDistinctSourceWallets } from '../services/wallet-service';
import { env } from '../config/env';
import type { PolymarketBalanceSnapshot } from '../services/balance-sync';

const HEARTBEAT_PATH = env.HEARTBEAT_PATH;
const BALANCE_CACHE_TTL_MS = 5000;
let balanceCache: {
    expiresAt: number;
    snapshot: PolymarketBalanceSnapshot | null;
    error: string | null;
} = {
    expiresAt: 0,
    snapshot: null,
    error: null,
};

async function getCachedPolymarketBalance(): Promise<{
    snapshot: PolymarketBalanceSnapshot | null;
    error: string | null;
}> {
    if (!env.PRIVATE_KEY) {
        return { snapshot: null, error: 'PRIVATE_KEY не задан в .env' };
    }
    const now = Date.now();
    if (balanceCache.expiresAt > now) {
        return {
            snapshot: balanceCache.snapshot,
            error: balanceCache.error,
        };
    }
    try {
        const { fetchPolymarketBalance } = await import('../services/balance-sync');
        const snapshot = await fetchPolymarketBalance();
        balanceCache = {
            expiresAt: now + BALANCE_CACHE_TTL_MS,
            snapshot,
            error: null,
        };
        return { snapshot, error: null };
    } catch (e) {
        const error = e instanceof Error ? e.message : 'Failed to fetch Polymarket balance';
        balanceCache = {
            expiresAt: now + BALANCE_CACHE_TTL_MS,
            snapshot: null,
            error,
        };
        return { snapshot: null, error };
    }
}

function readHeartbeat(): { active: boolean; last_seen: string | null; seconds_ago: number | null } {
    try {
        if (!existsSync(HEARTBEAT_PATH)) return { active: false, last_seen: null, seconds_ago: null };
        const data = JSON.parse(readFileSync(HEARTBEAT_PATH, 'utf-8')) as { ts: number };
        const secondsAgo = Math.round((Date.now() - data.ts) / 1000);
        return {
            active: secondsAgo < 120,
            last_seen: new Date(data.ts).toISOString(),
            seconds_ago: secondsAgo,
        };
    } catch {
        return { active: false, last_seen: null, seconds_ago: null };
    }
}

const app = express();
const PORT = parseInt(process.env.DASHBOARD_PORT ?? '3001', 10);

app.use(cors({ origin: '*' }));
app.use(express.json());

app.use('/api/accounts', accountsRouter);
app.use('/api/trades', tradesRouter);
app.use('/api/pnl', pnlRouter);
app.use('/api/strategy', strategyRouter);
app.use('/api/strategies', strategyRouter);
app.use('/api/settings', settingsRouter);

app.get('/api/stats', async (_req: Request, res: Response) => {
    const stats = getOverallStats();
    const accountsRealBalance = stats.total_real_balance;

    if (!env.PRIVATE_KEY) {
        res.json({
            ...stats,
            accounts_real_balance: accountsRealBalance,
            polymarket_wallet: {
                configured: false,
                proxy_address: '',
                total: 0,
                available: 0,
                allowance: 0,
                cash_total: 0,
                cash_available: 0,
                positions_value: 0,
                portfolio_value: 0,
                error: 'PRIVATE_KEY не задан в .env',
            },
        });
        return;
    }

    const { snapshot: b, error } = await getCachedPolymarketBalance();
    if (b) {
        const display = b.portfolio_value;
        res.json({
            ...stats,
            total_real_balance: display,
            accounts_real_balance: accountsRealBalance,
            polymarket_wallet: {
                configured: true,
                proxy_address: b.proxy_address,
                total: b.total,
                available: b.available,
                allowance: b.allowance,
                cash_total: b.cash_total,
                cash_available: b.cash_available,
                positions_value: b.positions_value,
                portfolio_value: b.portfolio_value,
            },
        });
        return;
    }
    res.json({
        ...stats,
        accounts_real_balance: accountsRealBalance,
        polymarket_wallet: {
            configured: true,
            proxy_address: '',
            total: 0,
            available: 0,
            allowance: 0,
            cash_total: 0,
            cash_available: 0,
            positions_value: 0,
            portfolio_value: 0,
            error: error ?? 'Failed to fetch Polymarket balance',
        },
    });
});

app.get('/api/paper/positions', (req: Request, res: Response) => {
    const { account_id } = req.query as { account_id?: string };
    if (account_id) {
        res.json(getPaperPositions(account_id));
        return;
    }
    const accounts = getAllAccounts().filter(a => a.mode === 'paper');
    const all = accounts.flatMap(a => getPaperPositions(a.id));
    res.json(all);
});

app.post('/api/account/pause', (req: Request, res: Response) => {
    const { account_id } = req.body as { account_id?: string };
    if (!account_id) { res.status(400).json({ error: 'account_id required' }); return; }
    res.redirect(307, `/api/accounts/${account_id}/pause`);
});

app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/api/status', async (_req: Request, res: Response) => {
    try {
        const tradeCount = (db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number }).c;
        const accountCount = (db.prepare('SELECT COUNT(*) as c FROM accounts').get() as { c: number }).c;
        const pendingCount = (db.prepare('SELECT COUNT(*) as c FROM pending_trades').get() as { c: number }).c;
        const tradesByStatus = db.prepare(
            'SELECT status, COUNT(*) as count FROM trades GROUP BY status ORDER BY count DESC'
        ).all() as Array<{ status: string; count: number }>;
        const accounts = getAllAccounts().map(a => ({
            name: a.name,
            mode: a.mode,
            is_active: a.is_active,
            source_wallets: a.source_wallets,
        }));
        reloadWalletsFromDashboard();
        const watchedWallets = getDistinctSourceWallets(true);
        const heartbeat = readHeartbeat();
        const tradesByMode = db.prepare(
            "SELECT mode, COUNT(*) as count FROM trades GROUP BY mode"
        ).all() as Array<{ mode: string; count: number }>;
        const paperTrades = tradesByMode.find(r => r.mode === 'paper')?.count ?? 0;
        const realTrades = tradesByMode.find(r => r.mode === 'real')?.count ?? 0;
        const dryRun = env.DRY_RUN;

        let polymarket_wallet: {
            total: number; available: number; proxy_address: string;
            cash_total?: number; cash_available?: number; positions_value?: number; portfolio_value?: number;
            error?: string;
        } | null = null;
        if (env.PRIVATE_KEY) {
            const { snapshot: b, error } = await getCachedPolymarketBalance();
            if (b) {
                polymarket_wallet = {
                    total: b.total,
                    available: b.available,
                    proxy_address: b.proxy_address,
                    cash_total: b.cash_total,
                    cash_available: b.cash_available,
                    positions_value: b.positions_value,
                    portfolio_value: b.portfolio_value,
                };
            } else {
                polymarket_wallet = {
                    total: 0,
                    available: 0,
                    proxy_address: env.PROXY_WALLET_ADDRESS_OPTIONAL ?? '',
                    cash_total: 0,
                    cash_available: 0,
                    positions_value: 0,
                    portfolio_value: 0,
                    error: error ?? 'Failed to fetch Polymarket balance',
                };
            }
        }

        res.json({
            database_path: DB_PATH,
            trade_count: tradeCount,
            pending_count: pendingCount,
            account_count: accountCount,
            accounts,
            watched_wallets: watchedWallets,
            config_wallets: watchedWallets,
            trades_by_status: tradesByStatus,
            trades_paper: paperTrades,
            trades_real: realTrades,
            dry_run: dryRun,
            live_trading: !dryRun,
            polymarket_wallet,
            copytrade_active: heartbeat.active,
            copytrade_last_seen: heartbeat.last_seen,
            copytrade_seconds_ago: heartbeat.seconds_ago,
            hint: !heartbeat.active
                ? 'Copytrade bot is NOT running. Start it: npm run copytrade (in project root, separate terminal).'
                : tradeCount === 0 && pendingCount === 0
                    ? 'Bot is running but no trades yet. Waiting for target wallet to make a trade.'
                    : tradeCount === 0 && pendingCount > 0
                        ? `${pendingCount} trade(s) queued in pending_trades (paper balance may be low).`
                        : dryRun && tradeCount > 0
                            ? `DRY_RUN=true: ${tradeCount} сделок только в дашборде (симуляция). На Polymarket ордеров нет. Поставьте DRY_RUN=false и перезапустите copytrade.`
                            : !dryRun && paperTrades > 0 && realTrades === 0
                                ? `${paperTrades} сделок в БД с mode=paper. Для Polymarket нужен аккаунт mode=real и DRY_RUN=false.`
                                : undefined,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

app.get('/api/health/detailed', async (_req: Request, res: Response) => {
    const result: {
        database: { ok: boolean; error: string | null };
        polymarket_api: { ok: boolean; error: string | null; latency_ms: number | null };
        timestamp: string;
    } = {
        database: { ok: false, error: null },
        polymarket_api: { ok: false, error: null, latency_ms: null },
        timestamp: new Date().toISOString(),
    };

    // Check DB
    try {
        db.prepare('SELECT 1').get();
        result.database = { ok: true, error: null };
    } catch (e) {
        result.database = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }

    // Check Polymarket API
    const t0 = Date.now();
    try {
        const resp = await fetch('https://clob.polymarket.com/', {
            signal: AbortSignal.timeout(5000),
        });
        result.polymarket_api = {
            ok: resp.ok || resp.status < 500,
            error: resp.ok || resp.status < 500 ? null : `HTTP ${resp.status}`,
            latency_ms: Date.now() - t0,
        };
    } catch (e) {
        result.polymarket_api = {
            ok: false,
            error: e instanceof Error ? e.message.substring(0, 80) : 'Unreachable',
            latency_ms: Date.now() - t0,
        };
    }

    res.json(result);
});

app.get('/api/balance/diagnostic', async (_req: Request, res: Response) => {
    try {
        const { diagnosePolymarketBalance } = await import('../services/balance-sync');
        const result = await diagnosePolymarketBalance();
        res.json({
            ...result,
            dry_run: env.DRY_RUN,
            live_trading: env.LIVE_TRADING,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

app.get('/api/balance/live', async (_req: Request, res: Response) => {
    try {
        const { fetchPolymarketBalance } = await import('../services/balance-sync');
        const snapshot = await fetchPolymarketBalance();
        res.json(snapshot);
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to fetch live balance' });
    }
});

app.post('/api/balance/refresh', async (_req: Request, res: Response) => {
    try {
        const { syncPolymarketBalanceToAccounts } = await import('../services/balance-sync');
        const result = await syncPolymarketBalanceToAccounts();
        const displayBalance = result.balance.portfolio_value;
        res.json({
            success: true,
            balance: displayBalance,
            total: result.balance.total,
            available: result.balance.available,
            allowance: result.balance.allowance,
            cash_total: result.balance.cash_total,
            cash_available: result.balance.cash_available,
            positions_value: result.balance.positions_value,
            portfolio_value: result.balance.portfolio_value,
            proxy_address: result.balance.proxy_address,
            accounts_updated: result.accounts_updated,
            warning: result.warning,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Balance refresh failed' });
    }
});

app.post('/api/market/resolve', async (_req: Request, res: Response) => {
    try {
        const { resolveOpenTrades } = await import('../services/market-resolver');
        await resolveOpenTrades();
        res.json({ success: true, message: 'Market resolution check completed' });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Resolution failed' });
    }
});

app.get('/api/accounts/:accountId/comparison', (req: Request, res: Response) => {
    try {
        const { accountId } = req.params;
        const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as { source_wallet: string } | undefined;
        if (!account) {
            res.status(404).json({ error: 'Account not found' });
            return;
        }

        const sourceWallet = account.source_wallet;

        // Our stats for this account
        const ourTrades = db.prepare('SELECT * FROM trades WHERE account_id = ?').all(accountId) as Array<{ status: string; notional_value: number }>;
        const ourTotalTrades = ourTrades.length;
        const ourVolume = ourTrades.reduce((sum, t) => sum + t.notional_value, 0);
        const ourWins = ourTrades.filter(t => t.status === 'WIN').length;
        const ourLosses = ourTrades.filter(t => t.status === 'LOSS').length;
        const ourClosed = ourTrades.filter(t => ['CLOSED', 'WIN', 'LOSS'].includes(t.status));

        const ourPnlTrades = db.prepare(`
            SELECT t.*, ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl FROM trades t
            ${TRADE_PNL_JOIN}
            WHERE t.account_id = ? AND t.status IN ('CLOSED', 'WIN', 'LOSS')
        `).all(accountId) as Array<{ realized_pnl: number }>;
        const ourPnl = ourPnlTrades.reduce((sum, t) => sum + (t.realized_pnl ?? 0), 0);
        const ourWinRate = ourClosed.length > 0 ? (ourWins / ourClosed.length) * 100 : 0;

        // Source wallet stats (all trades from this source wallet across all accounts)
        const sourceTrades = db.prepare('SELECT * FROM trades WHERE source_wallet = ?').all(sourceWallet) as Array<{ status: string; notional_value: number }>;
        const sourceTotalTrades = sourceTrades.length;
        const sourceVolume = sourceTrades.reduce((sum, t) => sum + t.notional_value, 0);
        const sourceWins = sourceTrades.filter(t => t.status === 'WIN').length;
        const sourceLosses = sourceTrades.filter(t => t.status === 'LOSS').length;
        const sourceClosed = sourceTrades.filter(t => ['CLOSED', 'WIN', 'LOSS'].includes(t.status));

        const sourcePnlTrades = db.prepare(`
            SELECT t.*, ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl FROM trades t
            ${TRADE_PNL_JOIN}
            WHERE t.source_wallet = ? AND t.status IN ('CLOSED', 'WIN', 'LOSS')
        `).all(sourceWallet) as Array<{ realized_pnl: number }>;
        const sourcePnl = sourcePnlTrades.reduce((sum, t) => sum + (t.realized_pnl ?? 0), 0);
        const sourceWinRate = sourceClosed.length > 0 ? (sourceWins / sourceClosed.length) * 100 : 0;

        res.json({
            source_wallet: sourceWallet,
            our: {
                total_trades: ourTotalTrades,
                volume: Math.round(ourVolume * 100) / 100,
                wins: ourWins,
                losses: ourLosses,
                pnl: Math.round(ourPnl * 100) / 100,
                win_rate: Math.round(ourWinRate * 10) / 10,
            },
            source: {
                total_trades: sourceTotalTrades,
                volume: Math.round(sourceVolume * 100) / 100,
                wins: sourceWins,
                losses: sourceLosses,
                pnl: Math.round(sourcePnl * 100) / 100,
                win_rate: Math.round(sourceWinRate * 10) / 10,
            },
            copy_rate: sourceTotalTrades > 0 ? Math.round((ourTotalTrades / sourceTotalTrades) * 100) : 0,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to get comparison stats' });
    }
});

// Diagnostic endpoints for debugging resolver
app.get('/api/diagnostic/open-trades', (_req: Request, res: Response) => {
    try {
        const openTrades = db.prepare(
            "SELECT id, account_id, market, asset, condition_id, outcome, side, price, size, status, entry_time, mode FROM trades WHERE status = 'OPEN' ORDER BY entry_time DESC"
        ).all();
        res.json({
            count: openTrades.length,
            trades: openTrades,
            message: openTrades.length === 0 ? 'No OPEN trades found. Trades may have different status (RECEIVED/EXECUTED/CLOSED/WIN/LOSS).' : undefined,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

app.get('/api/diagnostic/open-trades-analysis', async (_req: Request, res: Response) => {
    try {
        const { analyzeOpenTrades } = await import('../services/open-trades-diagnostic');
        const report = await analyzeOpenTrades(35);
        res.json(report);
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

app.get('/api/diagnostic/all-trades-status', (_req: Request, res: Response) => {
    try {
        const statuses = db.prepare(
            "SELECT status, COUNT(*) as count FROM trades GROUP BY status"
        ).all();
        res.json({ statuses });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

app.get('/api/diagnostic/gamma/:conditionId', async (req: Request, res: Response) => {
    try {
        const { conditionId } = req.params;
        const slug = req.query.slug as string | undefined;
        const tokenId = req.query.token_id as string | undefined;
        const { fetchMarket } = await import('../services/market-resolver');
        const market = await fetchMarket(String(conditionId), { slug, sampleTokenId: tokenId });
        res.json({
            conditionId,
            slug: slug ?? null,
            market,
            note: 'Gamma /markets/{conditionId} is invalid; resolver uses slug or clob_token_ids[] lookup.',
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

app.post('/api/diagnostic/resolve-test/:conditionId', async (req: Request, res: Response) => {
    try {
        const { conditionId } = req.params;
        const openTrades = db.prepare("SELECT * FROM trades WHERE condition_id = ? AND status = 'OPEN'").all(conditionId) as Array<{ market_slug?: string; asset?: string }>;
        const slug = openTrades.find(t => t.market_slug)?.market_slug;
        const tokenId = openTrades.find(t => t.asset)?.asset;
        const { fetchMarket } = await import('../services/market-resolver');
        const market = await fetchMarket(String(conditionId), { slug, sampleTokenId: tokenId });

        res.json({
            conditionId,
            market,
            open_trades_for_this_condition: openTrades,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

const server = createServer(app);
initWebSocketServer(server);

server.listen(PORT, () => {
    const tradeCount = (db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number }).c;
    reloadWalletsFromDashboard();
    console.log(`\n🌐 Dashboard API running at http://localhost:${PORT}`);
    console.log(`📡 WebSocket available at ws://localhost:${PORT}/ws`);
    console.log(`📊 REST API at http://localhost:${PORT}/api`);
    console.log(`💾 Database: ${DB_PATH} (${tradeCount} trades)\n`);
    broadcastLog(`Dashboard API started on port ${PORT}`);

    if (env.PRIVATE_KEY) {
        void import('../services/balance-sync')
            .then(m => m.syncPolymarketBalanceToAccounts())
            .then(r => {
                const b = r.balance.portfolio_value;
                console.log(`💰 Auto balance sync: portfolio $${b.toFixed(2)} (${r.accounts_updated} real account(s))`);
                if (r.warning) console.warn(`⚠️  ${r.warning}`);
            })
            .catch(e => {
                console.warn(`⚠️  Balance auto-sync skipped: ${e instanceof Error ? e.message : String(e)}`);
            });
    }
});

const resolverInterval = startMarketResolver();

// Process pending trades every 30 seconds when balance becomes available
import { processPendingTrades } from '../services/paper-trading';
const pendingInterval = setInterval(() => {
    try { processPendingTrades(); } catch (_) {}
}, 30000);

process.on('SIGINT', () => {
    clearInterval(resolverInterval);
    clearInterval(pendingInterval);
    server.close(() => {
        console.log('Dashboard API stopped');
        process.exit(0);
    });
});

process.on('SIGTERM', () => {
    clearInterval(resolverInterval);
    clearInterval(pendingInterval);
    server.close(() => {
        console.log('Dashboard API stopped');
        process.exit(0);
    });
});

export { app, server };
