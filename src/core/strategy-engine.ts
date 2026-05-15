import db from '../db/database';
import type { StrategyRule, StrategyWithRules } from '../db/types';

export function calculateOrderSize(
    rules: StrategyRule[],
    tradeSizeUsd: number,
    defaultSize: number
): number {
    const sorted = [...rules].sort((a, b) => a.priority - b.priority);
    for (const rule of sorted) {
        if (tradeSizeUsd >= rule.min_trade_size && tradeSizeUsd <= rule.max_trade_size) {
            return rule.order_size_usd;
        }
    }
    return defaultSize;
}

export function getStrategyForAccount(accountId: string): StrategyWithRules | null {
    const strategy = db.prepare(
        'SELECT * FROM strategies WHERE account_id = ? AND enabled = 1 LIMIT 1'
    ).get(accountId) as (Omit<StrategyWithRules, 'rules' | 'enabled'> & { enabled: number }) | undefined;

    if (!strategy) return null;

    const rules = db.prepare(
        'SELECT * FROM strategy_rules WHERE strategy_id = ? ORDER BY priority ASC'
    ).all(strategy.id) as StrategyRule[];

    return {
        ...strategy,
        enabled: strategy.enabled === 1,
        rules,
    };
}

export function createDefaultStrategy(accountId: string, strategyId: string): void {
    db.prepare(
        'INSERT OR IGNORE INTO strategies (id, account_id, name, enabled, default_size) VALUES (?, ?, ?, 1, 1)'
    ).run(strategyId, accountId, 'Default Strategy');

    const defaultRules = [
        { min: 0, max: 20, size: 0.1, priority: 1 },
        { min: 21, max: 100, size: 1, priority: 2 },
        { min: 101, max: 1000, size: 2, priority: 3 },
        { min: 1001, max: 999999, size: 5, priority: 4 },
    ];

    const insertRule = db.prepare(
        'INSERT OR IGNORE INTO strategy_rules (id, strategy_id, min_trade_size, max_trade_size, order_size_usd, priority) VALUES (?, ?, ?, ?, ?, ?)'
    );

    for (const rule of defaultRules) {
        insertRule.run(
            `${strategyId}-rule-${rule.priority}`,
            strategyId,
            rule.min,
            rule.max,
            rule.size,
            rule.priority
        );
    }
}

export function updateStrategyRules(
    strategyId: string,
    rules: Array<{ min_trade_size: number; max_trade_size: number; order_size_usd: number; priority: number }>
): void {
    const deleteRules = db.prepare('DELETE FROM strategy_rules WHERE strategy_id = ?');
    const insertRule = db.prepare(
        'INSERT INTO strategy_rules (id, strategy_id, min_trade_size, max_trade_size, order_size_usd, priority) VALUES (?, ?, ?, ?, ?, ?)'
    );

    const transaction = db.transaction(() => {
        deleteRules.run(strategyId);
        for (let i = 0; i < rules.length; i++) {
            const r = rules[i];
            insertRule.run(
                `${strategyId}-rule-${Date.now()}-${i}`,
                strategyId,
                r.min_trade_size,
                r.max_trade_size,
                r.order_size_usd,
                r.priority
            );
        }
    });

    transaction();
}
