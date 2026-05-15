import { Router } from 'express';
import type { Request, Response } from 'express';
import {
    getAllAccounts,
    getAccountById,
    createAccount,
    updateAccount,
    deleteAccount,
    pauseAccount,
    resumeAccount,
} from '../../services/wallet-service';
import { getAccountStats } from '../../core/pnl-engine';
import { getStrategyForAccount } from '../../core/strategy-engine';
import { resetPaperAccount } from '../../services/paper-trading';
import db from '../../db/database';
import type { Trade } from '../../db/types';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
    const accounts = getAllAccounts();
    res.json(accounts);
});

router.post('/', (req: Request, res: Response) => {
    const { name, wallet_address, source_wallets, mode, initial_balance } = req.body as {
        name?: string; wallet_address?: string; source_wallets?: string[];
        mode?: 'real' | 'paper'; initial_balance?: number;
    };

    if (!name) {
        res.status(400).json({ error: 'name is required' });
        return;
    }

    const account = createAccount({ name, wallet_address, source_wallets, mode, initial_balance });
    res.status(201).json(account);
});

router.get('/:id', (req: Request, res: Response) => {
    const account = getAccountById(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    const stats = getAccountStats(req.params.id as string);
    const strategy = getStrategyForAccount(req.params.id as string);
    res.json({ ...account, stats, strategy });
});

router.patch('/:id', (req: Request, res: Response) => {
    const updated = updateAccount(req.params.id as string, req.body as Parameters<typeof updateAccount>[1]);
    if (!updated) { res.status(404).json({ error: 'Account not found' }); return; }
    res.json(updated);
});

router.delete('/:id', (req: Request, res: Response) => {
    const deleted = deleteAccount(req.params.id as string);
    if (!deleted) { res.status(404).json({ error: 'Account not found' }); return; }
    res.json({ success: true });
});

router.post('/:id/pause', (req: Request, res: Response) => {
    const account = pauseAccount(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    res.json(account);
});

router.post('/:id/resume', (req: Request, res: Response) => {
    const account = resumeAccount(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    res.json(account);
});

router.post('/:id/reset', (req: Request, res: Response) => {
    const account = getAccountById(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    if (account.mode !== 'paper') { res.status(400).json({ error: 'Only paper accounts can be reset' }); return; }
    resetPaperAccount(req.params.id as string);
    res.json({ success: true });
});

router.get('/:id/stats', (req: Request, res: Response) => {
    const account = getAccountById(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    res.json(getAccountStats(req.params.id as string));
});

router.get('/:id/trades', (req: Request, res: Response) => {
    const { status, limit = '50', offset = '0' } = req.query as Record<string, string>;
    let query = 'SELECT * FROM trades WHERE account_id = ?';
    const params: (string | number)[] = [req.params.id as string];
    if (status) { query += ' AND status = ?'; params.push(status); }
    query += ' ORDER BY entry_time DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));
    const trades = db.prepare(query).all(...params) as Trade[];
    res.json(trades);
});

export default router;
