import { Router } from 'express';
import type { Request, Response } from 'express';
import db from '../../db/database';
import { TRADE_REALIZED_PNL_EXPR, TRADE_PNL_JOIN } from '../../db/trade-queries';
import type { Trade } from '../../db/types';

const router = Router();

router.get('/', (req: Request, res: Response) => {
    const {
        account_id,
        source_wallet,
        market,
        outcome,
        side,
        status,
        mode,
        profit,
        from,
        to,
        limit = '500',
        offset = '0',
    } = req.query as Record<string, string>;

    let query = `
        SELECT t.*, ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl
        FROM trades t
        ${TRADE_PNL_JOIN}
        WHERE 1=1
    `;
    const params: (string | number)[] = [];

    if (account_id) { query += ' AND t.account_id = ?'; params.push(account_id); }
    if (source_wallet) { query += ' AND LOWER(t.source_wallet) = LOWER(?)'; params.push(source_wallet); }
    if (market) { query += ' AND t.market LIKE ?'; params.push(`%${market}%`); }
    if (outcome) { query += ' AND LOWER(t.outcome) = LOWER(?)'; params.push(outcome); }
    if (side) { query += ' AND t.side = ?'; params.push(side.toUpperCase()); }
    if (status) { query += ' AND t.status = ?'; params.push(status.toUpperCase()); }
    if (mode) { query += ' AND t.mode = ?'; params.push(mode); }
    if (from) { query += ' AND t.entry_time >= ?'; params.push(from); }
    if (to) { query += ' AND t.entry_time <= ?'; params.push(to); }
    if (profit === 'true') { query += ' AND p.realized_pnl > 0'; }
    if (profit === 'false') { query += ' AND p.realized_pnl < 0'; }

    query += ' ORDER BY t.entry_time DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));

    const trades = db.prepare(query).all(...params);
    res.json(trades);
});

router.get('/stats/summary', (_req: Request, res: Response) => {
    const summary = db.prepare(`
        SELECT
            COUNT(*) as total_trades,
            SUM(CASE WHEN status IN ('OPEN', 'RECEIVED', 'EXECUTED') THEN 1 ELSE 0 END) as open_trades,
            SUM(CASE WHEN status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW') THEN 1 ELSE 0 END) as closed_trades,
            SUM(CASE WHEN status = 'WIN' THEN 1 ELSE 0 END) as win_trades,
            SUM(CASE WHEN status = 'LOSS' THEN 1 ELSE 0 END) as loss_trades,
            SUM(CASE WHEN mode = 'real' THEN 1 ELSE 0 END) as real_trades,
            SUM(CASE WHEN mode = 'paper' THEN 1 ELSE 0 END) as paper_trades,
            SUM(CASE WHEN side = 'BUY' THEN 1 ELSE 0 END) as buy_trades,
            SUM(CASE WHEN side = 'SELL' THEN 1 ELSE 0 END) as sell_trades
        FROM trades
    `).get();
    res.json(summary);
});

router.get('/stats/top-markets', (req: Request, res: Response) => {
    const { account_id, limit = '10' } = req.query as Record<string, string>;
    let query = `
        SELECT
            t.market as market,
            COUNT(*) as trade_count,
            SUM(COALESCE(${TRADE_REALIZED_PNL_EXPR}, 0)) as total_pnl
        FROM trades t
        ${TRADE_PNL_JOIN}
        WHERE t.market != ''
    `;
    const params: (string | number)[] = [];
    if (account_id) { query += ' AND t.account_id = ?'; params.push(account_id); }
    query += ' GROUP BY market ORDER BY trade_count DESC LIMIT ?';
    params.push(parseInt(limit));

    const markets = db.prepare(query).all(...params);
    res.json(markets);
});

router.get('/:id', (req: Request, res: Response) => {
    const trade = db.prepare(`
        SELECT t.*, ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl
        FROM trades t
        ${TRADE_PNL_JOIN}
        WHERE t.id = ?
    `).get(req.params.id as string) as (Trade & { realized_pnl?: number }) | undefined;

    if (!trade) { res.status(404).json({ error: 'Trade not found' }); return; }
    res.json(trade);
});

export default router;
