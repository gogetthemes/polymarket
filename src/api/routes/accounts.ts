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
import { getStrategyForAccount, updateStrategyDefaultSize } from '../../core/strategy-engine';
import { applyTemplateToAccount, setAccountStrategyTemplate } from '../../services/strategy-templates';
import { getAggregateStats, getAccountsDashboardSummary } from '../../services/account-dashboard';
import { resetPaperAccount } from '../../services/paper-trading';
import db from '../../db/database';
import { TRADE_SELECT_WITH_PNL } from '../../db/trade-queries';
import type { Trade } from '../../db/types';

const router = Router();

function normalizeWallet(value: string): string {
    return value.trim().toLowerCase();
}

function findRealSourceWalletConflicts(params: {
    sourceWallets: string[];
    excludeAccountId?: string;
}): Array<{ accountId: string; accountName: string; overlappingWallets: string[] }> {
    const requested = new Set(params.sourceWallets.map(normalizeWallet));
    if (requested.size === 0) return [];
    const activeReal = getAllAccounts().filter(acc =>
        acc.mode === 'real' &&
        acc.is_active &&
        acc.id !== params.excludeAccountId
    );
    const conflicts: Array<{ accountId: string; accountName: string; overlappingWallets: string[] }> = [];
    for (const account of activeReal) {
        const overlaps = account.source_wallets
            .map(w => w.trim())
            .filter(Boolean)
            .filter(w => requested.has(normalizeWallet(w)));
        if (overlaps.length > 0) {
            conflicts.push({
                accountId: account.id,
                accountName: account.name,
                overlappingWallets: overlaps,
            });
        }
    }
    return conflicts;
}

router.get('/', (_req: Request, res: Response) => {
    const accounts = getAllAccounts();
    res.json(accounts);
});

/** Must be before /:id — otherwise "aggregate-stats" is treated as account id */
router.get('/aggregate-stats', (_req: Request, res: Response) => {
    try {
        res.json(getAggregateStats());
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to get aggregate stats' });
    }
});

router.get('/dashboard-summary', (_req: Request, res: Response) => {
    try {
        res.json(getAccountsDashboardSummary());
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to get dashboard summary' });
    }
});

router.post('/', (req: Request, res: Response) => {
    const { name, wallet_address, source_wallets, mode, initial_balance, default_order_size, strategy_template_id, strategy_name } = req.body as {
        name?: string; wallet_address?: string; source_wallets?: string[];
        mode?: 'real' | 'paper'; initial_balance?: number; default_order_size?: number;
        strategy_template_id?: string; strategy_name?: string;
    };

    if (!name) {
        res.status(400).json({ error: 'name is required' });
        return;
    }
    const wallets = (source_wallets ?? []).map(w => w.trim()).filter(Boolean);
    if (wallets.length === 0) {
        res.status(400).json({ error: 'At least one target wallet (source_wallets) is required' });
        return;
    }
    if ((mode ?? 'paper') === 'real') {
        const conflicts = findRealSourceWalletConflicts({ sourceWallets: wallets });
        if (conflicts.length > 0) {
            const overlapList = conflicts
                .flatMap(c => c.overlappingWallets)
                .map(normalizeWallet)
                .filter((value, index, arr) => arr.indexOf(value) === index);
            const accountList = conflicts.map(c => `${c.accountName} (${c.accountId})`).join(', ');
            res.status(409).json({
                error: `Real-account source wallet conflict for: ${overlapList.join(', ')}. ` +
                    `Already used by active real account(s): ${accountList}. ` +
                    'Use different source_wallets for each real account to avoid duplicate/conflicting orders.',
            });
            return;
        }
    }

    const account = createAccount({ name, wallet_address, source_wallets: wallets, mode, initial_balance, strategy_name });

    if (strategy_template_id) {
        applyTemplateToAccount(account.id, strategy_template_id);
    } else if (default_order_size && default_order_size > 0) {
        const strategy = getStrategyForAccount(account.id);
        if (strategy) {
            updateStrategyDefaultSize(strategy.id, default_order_size);
        }
    }

    const full = getAccountById(account.id);
    const stats = getAccountStats(account.id);
    const strategy = getStrategyForAccount(account.id);
    res.status(201).json({ ...full, stats, strategy });
});

router.get('/:id', (req: Request, res: Response) => {
    const account = getAccountById(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    const stats = getAccountStats(req.params.id as string);
    const strategy = getStrategyForAccount(req.params.id as string);
    res.json({ ...account, stats, strategy });
});

router.patch('/:id', (req: Request, res: Response) => {
    const { strategy_template_id, ...rest } = req.body as {
        strategy_template_id?: string;
        name?: string;
        wallet_address?: string;
        source_wallets?: string[];
        mode?: 'real' | 'paper';
        is_active?: boolean;
        initial_balance?: number;
        current_balance?: number;
    };

    const accountBefore = getAccountById(req.params.id as string);
    if (!accountBefore) { res.status(404).json({ error: 'Account not found' }); return; }
    if (accountBefore.mode === 'real' && (rest.initial_balance !== undefined || rest.current_balance !== undefined)) {
        res.status(400).json({ error: 'Use Sync Balance for real account balances' });
        return;
    }
    const nextMode = rest.mode ?? accountBefore.mode;
    const nextSourceWallets = (rest.source_wallets ?? accountBefore.source_wallets).map(w => w.trim()).filter(Boolean);
    const nextIsActive = rest.is_active ?? accountBefore.is_active;
    if (nextMode === 'real' && nextIsActive) {
        if (nextSourceWallets.length === 0) {
            res.status(400).json({ error: 'At least one target wallet (source_wallets) is required' });
            return;
        }
        const conflicts = findRealSourceWalletConflicts({
            sourceWallets: nextSourceWallets,
            excludeAccountId: accountBefore.id,
        });
        if (conflicts.length > 0) {
            const overlapList = conflicts
                .flatMap(c => c.overlappingWallets)
                .map(normalizeWallet)
                .filter((value, index, arr) => arr.indexOf(value) === index);
            const accountList = conflicts.map(c => `${c.accountName} (${c.accountId})`).join(', ');
            res.status(409).json({
                error: `Real-account source wallet conflict for: ${overlapList.join(', ')}. ` +
                    `Already used by active real account(s): ${accountList}. ` +
                    'Use different source_wallets for each real account to avoid duplicate/conflicting orders.',
            });
            return;
        }
    }

    const updated = updateAccount(req.params.id as string, rest);
    if (!updated) { res.status(404).json({ error: 'Account not found' }); return; }

    if (strategy_template_id) {
        const ok = applyTemplateToAccount(req.params.id as string, strategy_template_id);
        if (!ok) {
            res.status(404).json({ error: 'Strategy template not found' });
            return;
        }
    }

    const strategy = getStrategyForAccount(req.params.id as string);
    const full = getAccountById(req.params.id as string);
    res.json({ ...full, ...updated, strategy });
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

router.post('/:id/apply-strategy', (req: Request, res: Response) => {
    const { strategy_template_id } = req.body as { strategy_template_id?: string };
    if (!strategy_template_id) {
        res.status(400).json({ error: 'strategy_template_id is required' });
        return;
    }
    const ok = applyTemplateToAccount(req.params.id as string, strategy_template_id);
    if (!ok) { res.status(404).json({ error: 'Template or account not found' }); return; }
    const account = getAccountById(req.params.id as string);
    const strategy = getStrategyForAccount(req.params.id as string);
    res.json({ success: true, account, strategy });
});

router.get('/:id/stats', (req: Request, res: Response) => {
    const account = getAccountById(req.params.id as string);
    if (!account) { res.status(404).json({ error: 'Account not found' }); return; }
    res.json(getAccountStats(req.params.id as string));
});

router.get('/:id/trades', (req: Request, res: Response) => {
    const { status, limit = '50', offset = '0' } = req.query as Record<string, string>;
    let query = `${TRADE_SELECT_WITH_PNL} WHERE t.account_id = ?`;
    const params: (string | number)[] = [req.params.id as string];
    if (status) { query += ' AND t.status = ?'; params.push(status.toUpperCase()); }
    query += ' ORDER BY t.entry_time DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));
    const trades = db.prepare(query).all(...params) as Trade[];
    res.json(trades);
});

export default router;
