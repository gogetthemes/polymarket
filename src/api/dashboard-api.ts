import express, { Request, Response } from "express";
import cors from "cors";
import { createServer } from 'http';
import { initWebSocketServer, broadcastLog } from './websocket-server';
import accountsRouter from './routes/accounts';
import tradesRouter from './routes/trades';
import pnlRouter from './routes/pnl';
import strategyRouter from './routes/strategy';
import { getOverallStats } from '../core/pnl-engine';
import { getPaperPositions } from '../services/paper-trading';
import { getAllAccounts, updateBalance } from '../services/wallet-service';
import { startMarketResolver } from '../services/market-resolver';
import db, { DB_PATH } from '../db/database';
import { ensureDashboardAccounts } from '../services/wallet-service';
import { getTargetWallets } from '../copy-trade/core';
import { env } from '../config/env';

const app = express();
const PORT = parseInt(process.env.DASHBOARD_PORT ?? '3001', 10);

app.use(cors({ origin: '*' }));
app.use(express.json());

app.use('/api/accounts', accountsRouter);
app.use('/api/trades', tradesRouter);
app.use('/api/pnl', pnlRouter);
app.use('/api/strategy', strategyRouter);
app.use('/api/strategies', strategyRouter);

app.get('/api/stats', (_req: Request, res: Response) => {
    res.json(getOverallStats());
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

app.get('/api/status', (_req: Request, res: Response) => {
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
        const configWallets = getTargetWallets();

        res.json({
            database_path: DB_PATH,
            trade_count: tradeCount,
            pending_count: pendingCount,
            account_count: accountCount,
            accounts,
            config_wallets: configWallets,
            trades_by_status: tradesByStatus,
            hint: tradeCount === 0 && pendingCount === 0
                ? 'Restart copytrade after dashboard. Terminal "Copied" does not mean DB write — look for [Dashboard] Saved in bot logs.'
                : tradeCount === 0 && pendingCount > 0
                    ? `${pendingCount} trades in pending_trades (waiting for paper balance) — not shown on Trades page yet.`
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

app.post('/api/balance/refresh', async (_req: Request, res: Response) => {
    try {
        const { getClobClient } = await import('../providers/clobclient');
        const { getAvailableBalance } = await import('../utils/balance');
        const { AssetType } = await import('@polymarket/clob-client-v2');
        const { env } = await import('../config/env');
        if (!env.PRIVATE_KEY) {
            res.status(400).json({ error: 'No PRIVATE_KEY configured — balance sync requires real wallet setup' });
            return;
        }
        const client = await getClobClient();
        const balance = await getAvailableBalance(client, AssetType.COLLATERAL);
        const realAccounts = db.prepare("SELECT * FROM accounts WHERE mode = 'real'").all() as Array<{ id: string }>;
        for (const acc of realAccounts) {
            updateBalance(acc.id, balance);
        }
        res.json({ success: true, balance, accounts_updated: realAccounts.length });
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

app.get('/api/accounts/aggregate-stats', (_req: Request, res: Response) => {
    try {
        const accounts = db.prepare("SELECT * FROM accounts").all() as Array<{ id: string; mode: string; current_balance: number; initial_balance: number }>;

        const totalBalance = accounts.reduce((sum, a) => sum + a.current_balance, 0);
        const totalInitialBalance = accounts.reduce((sum, a) => sum + a.initial_balance, 0);

        const trades = db.prepare("SELECT * FROM trades").all() as Array<{ status: string; notional_value: number; mode: string }>;

        const totalTrades = trades.length;
        const totalVolume = trades.reduce((sum, t) => sum + t.notional_value, 0);
        const openTrades = trades.filter(t => t.status === 'OPEN' || t.status === 'RECEIVED' || t.status === 'EXECUTED').length;
        const winTrades = trades.filter(t => t.status === 'WIN').length;
        const lossTrades = trades.filter(t => t.status === 'LOSS').length;
        const drawTrades = trades.filter(t => t.status === 'DRAW').length;

        const closedTrades = trades.filter(t => ['CLOSED', 'WIN', 'LOSS', 'DRAW'].includes(t.status));
        const pnlTrades = db.prepare(`
            SELECT t.*, p.realized_pnl FROM trades t
            LEFT JOIN (SELECT trade_id, realized_pnl, MAX(timestamp) as max_ts FROM pnl_history GROUP BY trade_id) p
            ON p.trade_id = t.id
            WHERE t.status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW')
        `).all() as Array<{ realized_pnl: number }>;

        const totalPnl = pnlTrades.reduce((sum, t) => sum + (t.realized_pnl ?? 0), 0);
        const winRate = closedTrades.length > 0 ? (winTrades / closedTrades.length) * 100 : 0;

        const roi = totalInitialBalance > 0 ? ((totalPnl / totalInitialBalance) * 100) : 0;

        res.json({
            total_accounts: accounts.length,
            active_accounts: accounts.filter(a => a.current_balance > 0).length,
            total_balance: Math.round(totalBalance * 100) / 100,
            total_initial_balance: Math.round(totalInitialBalance * 100) / 100,
            total_trades: totalTrades,
            total_volume: Math.round(totalVolume * 100) / 100,
            open_trades: openTrades,
            win_trades: winTrades,
            loss_trades: lossTrades,
            draw_trades: drawTrades,
            total_pnl: Math.round(totalPnl * 100) / 100,
            win_rate: Math.round(winRate * 10) / 10,
            roi: Math.round(roi * 10) / 10,
        });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to get aggregate stats' });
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
            SELECT t.*, p.realized_pnl FROM trades t
            LEFT JOIN (SELECT trade_id, realized_pnl, MAX(timestamp) as max_ts FROM pnl_history GROUP BY trade_id) p
            ON p.trade_id = t.id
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
            SELECT t.*, p.realized_pnl FROM trades t
            LEFT JOIN (SELECT trade_id, realized_pnl, MAX(timestamp) as max_ts FROM pnl_history GROUP BY trade_id) p
            ON p.trade_id = t.id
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
    const wallets = getTargetWallets();
    if (wallets.length > 0) {
        ensureDashboardAccounts(wallets, {
            mode: env.DRY_RUN ? 'paper' : 'real',
            initial_balance: env.DRY_RUN ? 1000 : 0,
        });
    }
    console.log(`\n🌐 Dashboard API running at http://localhost:${PORT}`);
    console.log(`📡 WebSocket available at ws://localhost:${PORT}/ws`);
    console.log(`📊 REST API at http://localhost:${PORT}/api`);
    console.log(`💾 Database: ${DB_PATH} (${tradeCount} trades)\n`);
    broadcastLog(`Dashboard API started on port ${PORT}`);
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
