import { Router } from 'express';
import type { Request, Response } from 'express';
import db from '../../db/database';
import {
    getStrategyForAccount,
    updateStrategyRules,
    updateStrategyMeta,
    createDefaultStrategy,
    resetStrategyRulesToDefaults,
} from '../../core/strategy-engine';
import {
    listStrategyTemplates,
    getStrategyTemplate,
    createStrategyTemplate,
    updateStrategyTemplate,
    deleteStrategyTemplate,
    applyTemplateToAccount,
    resetTemplateRulesToDefaults,
} from '../../services/strategy-templates';
import { v4 as uuidv4 } from 'uuid';
import type { Strategy, StrategyRule } from '../../db/types';

const router = Router();

// --- Strategy templates (reusable presets) ---

router.get('/templates', (_req: Request, res: Response) => {
    res.json(listStrategyTemplates());
});

router.post('/templates', (req: Request, res: Response) => {
    const {
        name, default_size, min_coefficient, max_coefficient,
        min_entry_price, max_entry_price, min_target_notional, max_target_notional,
        strict_order_size, max_daily_trades_per_event, allowed_categories,
    } = req.body as {
        name?: string; default_size?: number; min_coefficient?: number; max_coefficient?: number;
        min_entry_price?: number; max_entry_price?: number;
        min_target_notional?: number; max_target_notional?: number;
        strict_order_size?: boolean | number; max_daily_trades_per_event?: number;
        allowed_categories?: string[] | string | null;
    };
    if (!name?.trim()) {
        res.status(400).json({ error: 'name is required' });
        return;
    }
    const t = createStrategyTemplate(name.trim(), {
        defaultSize: default_size ?? 1,
        minCoefficient: min_coefficient ?? 2,
        maxCoefficient: max_coefficient ?? 5.5,
        minEntryPrice: min_entry_price ?? 0,
        maxEntryPrice: max_entry_price ?? 1,
        minTargetNotional: min_target_notional ?? 0,
        maxTargetNotional: max_target_notional ?? 999999,
        strictOrderSize: strict_order_size ?? true,
        maxDailyTradesPerEvent: max_daily_trades_per_event ?? 3,
        allowedCategories: allowed_categories ?? null,
    });
    res.status(201).json(t);
});

router.get('/templates/:id', (req: Request, res: Response) => {
    const t = getStrategyTemplate(req.params.id as string);
    if (!t) { res.status(404).json({ error: 'Template not found' }); return; }
    res.json(t);
});

router.patch('/templates/:id', (req: Request, res: Response) => {
    const t = updateStrategyTemplate(req.params.id as string, req.body);
    if (!t) { res.status(404).json({ error: 'Template not found' }); return; }
    res.json(t);
});

router.delete('/templates/:id', (req: Request, res: Response) => {
    if (!deleteStrategyTemplate(req.params.id as string)) {
        res.status(404).json({ error: 'Template not found' });
        return;
    }
    res.json({ success: true });
});

router.post('/templates/:id/reset', (req: Request, res: Response) => {
    const t = resetTemplateRulesToDefaults(req.params.id as string);
    if (!t) { res.status(404).json({ error: 'Template not found' }); return; }
    res.json(t);
});

router.post('/templates/:id/apply', (req: Request, res: Response) => {
    const { account_id } = req.body as { account_id?: string };
    if (!account_id) {
        res.status(400).json({ error: 'account_id is required' });
        return;
    }
    if (!applyTemplateToAccount(account_id, req.params.id as string)) {
        res.status(404).json({ error: 'Template or account not found' });
        return;
    }
    res.json({ success: true, strategy: getStrategyForAccount(account_id) });
});

// --- Per-account strategies ---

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
    const {
        name, default_size, min_coefficient, max_coefficient,
        min_entry_price, max_entry_price, min_target_notional, max_target_notional,
        strict_order_size, max_daily_trades_per_event, allowed_categories,
    } = req.body as {
        name?: string; default_size?: number; min_coefficient?: number; max_coefficient?: number;
        min_entry_price?: number; max_entry_price?: number;
        min_target_notional?: number; max_target_notional?: number;
        strict_order_size?: boolean | number; max_daily_trades_per_event?: number;
        allowed_categories?: string[] | string | null;
    };
    const strategyId = uuidv4();
    db.prepare(
        `INSERT INTO strategies
        (id, account_id, name, enabled, default_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price, min_target_notional, max_target_notional)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
        strategyId, req.params.accountId as string, name ?? 'Custom Strategy',
        default_size ?? 1, min_coefficient ?? 2, max_coefficient ?? 5.5,
        min_entry_price ?? 0, max_entry_price ?? 1,
        min_target_notional ?? 0, max_target_notional ?? 999999
    );
    if (strict_order_size !== undefined || max_daily_trades_per_event !== undefined || allowed_categories !== undefined) {
        updateStrategyMeta(strategyId, { strict_order_size, max_daily_trades_per_event, allowed_categories });
    }
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(strategyId);
    res.status(201).json(strategy);
});

router.patch('/:id', (req: Request, res: Response) => {
    const {
        name, enabled, default_size, min_coefficient, max_coefficient,
        min_entry_price, max_entry_price, min_target_notional, max_target_notional,
        strict_order_size, max_daily_trades_per_event, allowed_categories,
    } = req.body as {
        name?: string; enabled?: boolean; default_size?: number;
        min_coefficient?: number; max_coefficient?: number;
        min_entry_price?: number; max_entry_price?: number;
        min_target_notional?: number; max_target_notional?: number;
        strict_order_size?: boolean | number; max_daily_trades_per_event?: number;
        allowed_categories?: string[] | string | null;
    };
    updateStrategyMeta(req.params.id as string, {
        name, enabled, default_size, min_coefficient, max_coefficient,
        min_entry_price, max_entry_price, min_target_notional, max_target_notional,
        strict_order_size, max_daily_trades_per_event, allowed_categories,
    });
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(req.params.id as string);
    res.json(strategy);
});

router.post('/:id/rules', (req: Request, res: Response) => {
    const rules = req.body as Array<{
        min_trade_size: number; max_trade_size: number;
        min_coefficient?: number; max_coefficient?: number;
        min_entry_price?: number; max_entry_price?: number;
        order_size_usd: number; priority: number;
    }>;
    if (!Array.isArray(rules)) { res.status(400).json({ error: 'rules must be an array' }); return; }
    updateStrategyRules(req.params.id as string, rules);
    const updated = db.prepare('SELECT * FROM strategy_rules WHERE strategy_id = ? ORDER BY priority ASC').all(req.params.id as string);
    res.json(updated);
});

router.post('/update', (req: Request, res: Response) => {
    const {
        strategy_id, rules, name, enabled, default_size,
        min_coefficient, max_coefficient, min_entry_price, max_entry_price,
        min_target_notional, max_target_notional,
        max_signal_age_ms, market_cooldown_ms, match_phase_filter,
        strict_order_size, max_daily_trades_per_event, allowed_categories,
    } = req.body as {
        strategy_id: string; rules?: unknown[]; name?: string; enabled?: boolean;
        default_size?: number; min_coefficient?: number; max_coefficient?: number;
        min_entry_price?: number; max_entry_price?: number;
        min_target_notional?: number; max_target_notional?: number;
        max_signal_age_ms?: number; market_cooldown_ms?: number;
        match_phase_filter?: 'all' | 'prematch' | 'live';
        strict_order_size?: boolean | number; max_daily_trades_per_event?: number;
        allowed_categories?: string[] | string | null;
    };
    if (!strategy_id) { res.status(400).json({ error: 'strategy_id is required' }); return; }
    updateStrategyMeta(strategy_id, {
        name, enabled, default_size, min_coefficient, max_coefficient,
        min_entry_price, max_entry_price, min_target_notional, max_target_notional,
        max_signal_age_ms, market_cooldown_ms, match_phase_filter,
        strict_order_size, max_daily_trades_per_event, allowed_categories,
    });
    if (Array.isArray(rules)) {
        updateStrategyRules(strategy_id, rules as Array<{
            min_trade_size: number; max_trade_size: number;
            min_coefficient?: number; max_coefficient?: number;
            min_entry_price?: number; max_entry_price?: number;
            order_size_usd: number; priority: number;
        }>);
    }
    const row = db.prepare('SELECT account_id FROM strategies WHERE id = ?').get(strategy_id) as
        { account_id: string } | undefined;
    res.json({
        success: true,
        strategy: row ? getStrategyForAccount(row.account_id) : null,
    });
});

router.delete('/:id/rules', (req: Request, res: Response) => {
    db.prepare('DELETE FROM strategy_rules WHERE strategy_id = ?').run(req.params.id as string);
    res.json({ success: true });
});

router.post('/:id/reset', (req: Request, res: Response) => {
    const strategy = db.prepare('SELECT * FROM strategies WHERE id = ?').get(req.params.id as string) as Strategy | undefined;
    if (!strategy) { res.status(404).json({ error: 'Strategy not found' }); return; }
    resetStrategyRulesToDefaults(strategy.id);
    res.json({ success: true, strategy: getStrategyForAccount(strategy.account_id) });
});

export default router;
