import { Router } from 'express';
import type { Request, Response } from 'express';
import db from '../../db/database';
import { getStrategyForAccount, updateStrategyRules, createDefaultStrategy } from '../../core/strategy-engine';
import { v4 as uuidv4 } from 'uuid';
import type { Strategy, StrategyRule } from '../../db/types';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
    const strategies = db.prepare('SELECT * FROM strategies').all() as Strategy[];
    res.json(strategies);
});

router.get('/account/:accountId', (req: Request, res: Response) => {
    const strategy = getStrategyForAccount(req.params.accountId as string);
    if (!strategy) { res.status(404).json({ error: 'No strategy found for this account' }); return; }
    res.json(strategy);
});

router.get('/:id', (req: Request, res: Response) => {
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(req.params.id as string) as Strategy | undefined;
    if (!strategy) { res.status(404).json({ error: 'Strategy not found' }); return; }
    const rules = db.prepare('SELECT * FROM strategy_rules WHERE strategy_id = ? ORDER BY priority ASC').all(req.params.id as string) as StrategyRule[];
    res.json({ ...strategy, enabled: strategy.enabled, rules });
});

router.post('/account/:accountId', (req: Request, res: Response) => {
    const { name, default_size } = req.body as { name?: string; default_size?: number };
    const strategyId = uuidv4();
    db.prepare('INSERT INTO strategies (id, account_id, name, enabled, default_size) VALUES (?, ?, ?, 1, ?)')
        .run(strategyId, req.params.accountId as string, name ?? 'Custom Strategy', default_size ?? 1);
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(strategyId);
    res.status(201).json(strategy);
});

router.patch('/:id', (req: Request, res: Response) => {
    const { name, enabled, default_size } = req.body as { name?: string; enabled?: boolean; default_size?: number };
    const fields: string[] = [];
    const values: unknown[] = [];
    if (name !== undefined) { fields.push('name = ?'); values.push(name); }
    if (enabled !== undefined) { fields.push('enabled = ?'); values.push(enabled ? 1 : 0); }
    if (default_size !== undefined) { fields.push('default_size = ?'); values.push(default_size); }
    if (fields.length === 0) { res.status(400).json({ error: 'No fields to update' }); return; }
    values.push(req.params.id as string);
    db.prepare(`UPDATE strategies SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(req.params.id as string);
    res.json(strategy);
});

router.post('/:id/rules', (req: Request, res: Response) => {
    const rules = req.body as Array<{
        min_trade_size: number; max_trade_size: number;
        order_size_usd: number; priority: number;
    }>;
    if (!Array.isArray(rules)) { res.status(400).json({ error: 'rules must be an array' }); return; }
    updateStrategyRules(req.params.id as string, rules);
    const updated = db.prepare('SELECT * FROM strategy_rules WHERE strategy_id = ? ORDER BY priority ASC').all(req.params.id as string);
    res.json(updated);
});

router.post('/update', (req: Request, res: Response) => {
    const { strategy_id, rules, name, enabled, default_size } = req.body as {
        strategy_id: string; rules?: unknown[]; name?: string; enabled?: boolean; default_size?: number;
    };
    if (!strategy_id) { res.status(400).json({ error: 'strategy_id is required' }); return; }
    const fields: string[] = [];
    const values: unknown[] = [];
    if (name !== undefined) { fields.push('name = ?'); values.push(name); }
    if (enabled !== undefined) { fields.push('enabled = ?'); values.push(enabled ? 1 : 0); }
    if (default_size !== undefined) { fields.push('default_size = ?'); values.push(default_size); }
    if (fields.length > 0) {
        values.push(strategy_id);
        db.prepare(`UPDATE strategies SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    }
    if (Array.isArray(rules)) {
        updateStrategyRules(strategy_id, rules as Array<{ min_trade_size: number; max_trade_size: number; order_size_usd: number; priority: number }>);
    }
    res.json({ success: true });
});

router.delete('/:id/rules', (req: Request, res: Response) => {
    db.prepare('DELETE FROM strategy_rules WHERE strategy_id = ?').run(req.params.id as string);
    res.json({ success: true });
});

router.post('/:id/reset', (req: Request, res: Response) => {
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(req.params.id as string) as Strategy | undefined;
    if (!strategy) { res.status(404).json({ error: 'Strategy not found' }); return; }
    createDefaultStrategy(strategy.account_id, strategy.id);
    res.json({ success: true });
});

export default router;
