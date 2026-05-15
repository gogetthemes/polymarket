import { Router } from 'express';
import type { Request, Response } from 'express';
import {
    getDailyPnl,
    getWeeklyPnl,
    getMonthlyPnl,
    getAccountStats,
    getOverallStats,
    getPnlBySourceWallet,
} from '../../core/pnl-engine';
import { getAllAccounts } from '../../services/wallet-service';
import db from '../../db/database';

const router = Router();

router.get('/stats', (_req: Request, res: Response) => {
    res.json(getOverallStats());
});

router.get('/account/:id', (req: Request, res: Response) => {
    const { period = 'daily', days = '30' } = req.query as Record<string, string>;
    let data;
    if (period === 'weekly') data = getWeeklyPnl(req.params.id as string);
    else if (period === 'monthly') data = getMonthlyPnl(req.params.id as string);
    else data = getDailyPnl(req.params.id as string, parseInt(days));
    res.json(data);
});

router.get('/account/:id/stats', (req: Request, res: Response) => {
    res.json(getAccountStats(req.params.id as string));
});

router.get('/account/:id/by-wallet', (req: Request, res: Response) => {
    res.json(getPnlBySourceWallet(req.params.id as string));
});

router.get('/daily', (req: Request, res: Response) => {
    const { account_id, days = '30' } = req.query as Record<string, string>;
    if (account_id) {
        res.json(getDailyPnl(account_id, parseInt(days)));
        return;
    }
    const accounts = getAllAccounts();
    const aggregated: Record<string, { date: string; realized_pnl: number; unrealized_pnl: number; total_pnl: number }> = {};
    for (const acc of accounts) {
        const daily = getDailyPnl(acc.id, parseInt(days));
        for (const row of daily) {
            if (!aggregated[row.date]) {
                aggregated[row.date] = { date: row.date, realized_pnl: 0, unrealized_pnl: 0, total_pnl: 0 };
            }
            aggregated[row.date].realized_pnl += row.realized_pnl;
            aggregated[row.date].unrealized_pnl += row.unrealized_pnl;
            aggregated[row.date].total_pnl += row.total_pnl;
        }
    }
    res.json(Object.values(aggregated).sort((a, b) => a.date.localeCompare(b.date)));
});

router.get('/history', (req: Request, res: Response) => {
    const { account_id, limit = '200' } = req.query as Record<string, string>;
    let query = 'SELECT p.*, t.market, t.side, t.mode FROM pnl_history p LEFT JOIN trades t ON p.trade_id = t.id WHERE 1=1';
    const params: (string | number)[] = [];
    if (account_id) { query += ' AND p.account_id = ?'; params.push(account_id); }
    query += ' ORDER BY p.timestamp DESC LIMIT ?';
    params.push(parseInt(limit));
    res.json(db.prepare(query).all(...params));
});

export default router;
