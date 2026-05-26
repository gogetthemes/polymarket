import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { createDefaultStrategy, parseAllowedCategories, updateStrategyRules, TIERED_SIZE_RULES } from '../core/strategy-engine';
import type { StrategyRule } from '../db/types';

export interface StrategyTemplate {
    id: string;
    name: string;
    default_size: number;
    min_coefficient: number;
    max_coefficient: number;
    min_entry_price?: number;
    max_entry_price?: number;
    min_target_notional?: number;
    max_target_notional?: number;
    max_signal_age_ms?: number;
    market_cooldown_ms?: number;
    match_phase_filter?: string;
    strict_order_size?: boolean | number;
    max_daily_trades_per_event?: number;
    allowed_categories?: string[] | string | null;
    created_at: string;
    rules: StrategyRule[];
}

export interface CreateTemplateOptions {
    defaultSize?: number;
    minCoefficient?: number;
    maxCoefficient?: number;
    minEntryPrice?: number;
    maxEntryPrice?: number;
    minTargetNotional?: number;
    maxTargetNotional?: number;
    strictOrderSize?: boolean | number;
    maxDailyTradesPerEvent?: number;
    allowedCategories?: string[] | string | null;
}

function serializeAllowedCategories(value: unknown): string | null {
    const categories = parseAllowedCategories(value);
    return categories.length > 0 ? JSON.stringify(categories) : null;
}

function hydrateTemplate<T extends { allowed_categories?: unknown }>(template: T): T & { allowed_categories: string[] } {
    return { ...template, allowed_categories: parseAllowedCategories(template.allowed_categories) };
}

export function listStrategyTemplates(): StrategyTemplate[] {
    const templates = db.prepare('SELECT * FROM strategy_templates ORDER BY name ASC').all() as Array<
        Omit<StrategyTemplate, 'rules'>
    >;
    return templates.map(t => ({
        ...hydrateTemplate(t),
        rules: db.prepare(
            'SELECT * FROM strategy_template_rules WHERE template_id = ? ORDER BY priority ASC'
        ).all(t.id) as StrategyRule[],
    }));
}

export function getStrategyTemplate(id: string): StrategyTemplate | null {
    const t = db.prepare('SELECT * FROM strategy_templates WHERE id = ?').get(id) as
        Omit<StrategyTemplate, 'rules'> | undefined;
    if (!t) return null;
    return {
        ...hydrateTemplate(t),
        rules: db.prepare(
            'SELECT * FROM strategy_template_rules WHERE template_id = ? ORDER BY priority ASC'
        ).all(id) as StrategyRule[],
    };
}

export function setAccountStrategyTemplate(accountId: string, templateId: string | null): void {
    db.prepare('UPDATE accounts SET strategy_template_id = ? WHERE id = ?').run(templateId, accountId);
}

export function createStrategyTemplate(name: string, opts: CreateTemplateOptions = {}): StrategyTemplate {
    const id = uuidv4();
    const now = new Date().toISOString();
    const minCoef = opts.minCoefficient ?? 2;
    const maxCoef = opts.maxCoefficient ?? 5.5;

    db.prepare(
        `INSERT INTO strategy_templates
        (id, name, default_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price,
        min_target_notional, max_target_notional, max_signal_age_ms, market_cooldown_ms, match_phase_filter,
        strict_order_size, max_daily_trades_per_event, allowed_categories, created_at)
        VALUES (?, ?, ?, ?, ?, 0, 1, 0, 999999, 30000, 900000, 'all', ?, ?, ?, ?)`
    ).run(
        id,
        name,
        opts.defaultSize ?? 1,
        minCoef,
        maxCoef,
        opts.strictOrderSize === undefined ? 1 : opts.strictOrderSize ? 1 : 0,
        opts.maxDailyTradesPerEvent ?? 3,
        serializeAllowedCategories(opts.allowedCategories),
        now
    );

    const insert = db.prepare(
        `INSERT INTO strategy_template_rules
        (id, template_id, min_trade_size, max_trade_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price, order_size_usd, priority)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of TIERED_SIZE_RULES) {
        insert.run(
            `${id}-rule-${r.priority}`,
            id,
            r.min_trade_size,
            r.max_trade_size,
            0,
            999,
            0,
            1,
            r.order_size_usd,
            r.priority
        );
    }

    return getStrategyTemplate(id)!;
}

export function updateStrategyTemplate(
    id: string,
    data: {
        name?: string;
        default_size?: number;
        min_coefficient?: number;
        max_coefficient?: number;
        min_entry_price?: number;
        max_entry_price?: number;
        min_target_notional?: number;
        max_target_notional?: number;
        max_signal_age_ms?: number;
        market_cooldown_ms?: number;
        match_phase_filter?: string;
        strict_order_size?: boolean | number;
        max_daily_trades_per_event?: number;
        allowed_categories?: string[] | string | null;
        rules?: Array<{
            min_trade_size: number;
            max_trade_size: number;
            min_coefficient?: number;
            max_coefficient?: number;
            min_entry_price?: number;
            max_entry_price?: number;
            order_size_usd: number;
            priority: number;
        }>;
    }
): StrategyTemplate | null {
    const fields: string[] = [];
    const values: unknown[] = [];
    if (data.name !== undefined) { fields.push('name = ?'); values.push(data.name); }
    if (data.default_size !== undefined) { fields.push('default_size = ?'); values.push(data.default_size); }
    if (data.min_coefficient !== undefined) { fields.push('min_coefficient = ?'); values.push(data.min_coefficient); }
    if (data.max_coefficient !== undefined) { fields.push('max_coefficient = ?'); values.push(data.max_coefficient); }
    if (data.min_entry_price !== undefined) { fields.push('min_entry_price = ?'); values.push(data.min_entry_price); }
    if (data.max_entry_price !== undefined) { fields.push('max_entry_price = ?'); values.push(data.max_entry_price); }
    if (data.min_target_notional !== undefined) { fields.push('min_target_notional = ?'); values.push(data.min_target_notional); }
    if (data.max_target_notional !== undefined) { fields.push('max_target_notional = ?'); values.push(data.max_target_notional); }
    if (data.max_signal_age_ms !== undefined) { fields.push('max_signal_age_ms = ?'); values.push(data.max_signal_age_ms); }
    if (data.market_cooldown_ms !== undefined) { fields.push('market_cooldown_ms = ?'); values.push(data.market_cooldown_ms); }
    if (data.match_phase_filter !== undefined) { fields.push('match_phase_filter = ?'); values.push(data.match_phase_filter); }
    if (data.strict_order_size !== undefined) { fields.push('strict_order_size = ?'); values.push(data.strict_order_size ? 1 : 0); }
    if (data.max_daily_trades_per_event !== undefined) { fields.push('max_daily_trades_per_event = ?'); values.push(Math.max(0, Math.floor(data.max_daily_trades_per_event))); }
    if (data.allowed_categories !== undefined) { fields.push('allowed_categories = ?'); values.push(serializeAllowedCategories(data.allowed_categories)); }
    if (fields.length > 0) {
        values.push(id);
        db.prepare(`UPDATE strategy_templates SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    }

    if (Array.isArray(data.rules)) {
        db.prepare('DELETE FROM strategy_template_rules WHERE template_id = ?').run(id);
        const insert = db.prepare(
            `INSERT INTO strategy_template_rules
            (id, template_id, min_trade_size, max_trade_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price, order_size_usd, priority)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (let i = 0; i < data.rules.length; i++) {
            const r = data.rules[i];
            insert.run(
                `${id}-rule-${Date.now()}-${i}`,
                id,
                r.min_trade_size,
                r.max_trade_size,
                r.min_coefficient ?? 0,
                r.max_coefficient ?? 999,
                r.min_entry_price ?? 0,
                r.max_entry_price ?? 1,
                r.order_size_usd,
                r.priority
            );
        }
    }

    return getStrategyTemplate(id);
}

export function deleteStrategyTemplate(id: string): boolean {
    const r = db.prepare('DELETE FROM strategy_templates WHERE id = ?').run(id);
    return r.changes > 0;
}

export function resetTemplateRulesToDefaults(templateId: string): StrategyTemplate | null {
    const template = getStrategyTemplate(templateId);
    if (!template) return null;
    db.prepare('DELETE FROM strategy_template_rules WHERE template_id = ?').run(templateId);
    const insert = db.prepare(
        `INSERT INTO strategy_template_rules
        (id, template_id, min_trade_size, max_trade_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price, order_size_usd, priority)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of TIERED_SIZE_RULES) {
        insert.run(
            `${templateId}-rule-${r.priority}`,
            templateId,
            r.min_trade_size,
            r.max_trade_size,
            0,
            999,
            0,
            1,
            r.order_size_usd,
            r.priority
        );
    }
    return getStrategyTemplate(templateId);
}

/** Copy template onto account's strategy (creates default strategy if missing). */
export function applyTemplateToAccount(accountId: string, templateId: string): boolean {
    const template = getStrategyTemplate(templateId);
    if (!template) return false;

    let strategy = db.prepare('SELECT id FROM strategies WHERE account_id = ? LIMIT 1').get(accountId) as
        { id: string } | undefined;

    if (!strategy) {
        const strategyId = uuidv4();
        createDefaultStrategy(accountId, strategyId);
        strategy = { id: strategyId };
    }

    db.prepare(
        `UPDATE strategies SET name = ?, default_size = ?, enabled = 1,
        min_coefficient = ?, max_coefficient = ?, min_entry_price = ?, max_entry_price = ?,
        min_target_notional = ?, max_target_notional = ?,
        max_signal_age_ms = ?, market_cooldown_ms = ?, match_phase_filter = ?,
        strict_order_size = ?, max_daily_trades_per_event = ?, allowed_categories = ? WHERE id = ?`
    ).run(
        template.name,
        template.default_size,
        template.min_coefficient,
        template.max_coefficient,
        template.min_entry_price ?? 0,
        template.max_entry_price ?? 1,
        0,
        999999,
        template.max_signal_age_ms ?? 30000,
        template.market_cooldown_ms ?? 900000,
        template.match_phase_filter ?? 'all',
        template.strict_order_size === undefined ? 1 : template.strict_order_size ? 1 : 0,
        template.max_daily_trades_per_event ?? 3,
        serializeAllowedCategories(template.allowed_categories),
        strategy.id
    );

    const rules = template.rules.map((r, i) => {
        const rMin = r.min_coefficient ?? 0;
        const rMax = r.max_coefficient ?? 999;
        const explicitCoef = rMin > 0 || rMax < 999;
        return {
            min_trade_size: r.min_trade_size,
            max_trade_size: r.max_trade_size,
            min_coefficient: explicitCoef ? rMin : 0,
            max_coefficient: explicitCoef ? rMax : 999,
            min_entry_price: r.min_entry_price ?? 0,
            max_entry_price: r.max_entry_price ?? 1,
            order_size_usd: r.order_size_usd,
            priority: i + 1,
        };
    });

    updateStrategyRules(strategy.id, rules);
    setAccountStrategyTemplate(accountId, templateId);
    return true;
}
