import db from '../db/database';
import { priceToCoefficient } from './odds';
import type { StrategyRule, StrategyWithRules } from '../db/types';
import { isMarketOnCooldown } from '../services/market-cooldown';
import type { MatchPhase } from '../services/trade-metadata';

export type MatchPhaseFilter = 'all' | 'prematch' | 'live';

export interface StrategyTradeContext {
    signalLagMs?: number | null;
    matchPhase?: MatchPhase;
    conditionId?: string;
    marketCategory?: string | null;
    marketTags?: string[] | null;
    sportLabel?: string | null;
    betType?: string | null;
    sportsMarketType?: string | null;
}

/** Size tiers by target wallet trade size ($ notional). Coef filter is strategy-level only. */
export const TIERED_SIZE_RULES = [
    { min_trade_size: 0, max_trade_size: 20, order_size_usd: 0.1, priority: 1 },
    { min_trade_size: 21, max_trade_size: 100, order_size_usd: 1, priority: 2 },
    { min_trade_size: 101, max_trade_size: 1000, order_size_usd: 2, priority: 3 },
    { min_trade_size: 1001, max_trade_size: 999999, order_size_usd: 5, priority: 4 },
] as const;

export interface StrategyResolveResult {
    orderSizeUsd: number;
    coefficient: number;
    skipped: boolean;
    skipReason?: string;
    strictOrderSize?: boolean;
    maxDailyTradesPerEvent?: number;
}

export function normalizeCategoryKey(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function parseAllowedCategories(value: unknown): string[] {
    if (Array.isArray(value)) {
        return Array.from(new Set(value.map(String).map(normalizeCategoryKey).filter(Boolean)));
    }
    if (typeof value !== 'string') return [];
    const raw = value.trim();
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parseAllowedCategories(parsed);
    } catch {
        // Fall through to comma-separated legacy/manual values.
    }
    return Array.from(new Set(raw.split(',').map(normalizeCategoryKey).filter(Boolean)));
}

function serializeAllowedCategories(value: unknown): string | null {
    const categories = parseAllowedCategories(value);
    return categories.length > 0 ? JSON.stringify(categories) : null;
}

function hydrateAllowedCategories<T extends { allowed_categories?: unknown }>(row: T): T & { allowed_categories: string[] } {
    return {
        ...row,
        allowed_categories: parseAllowedCategories(row.allowed_categories),
    };
}

function strategyCoefficientBounds(strategy: StrategyWithRules): { min: number; max: number } {
    const s = strategy;
    return {
        min: s.min_coefficient ?? 0,
        max: s.max_coefficient ?? 999,
    };
}

function strategyPriceBounds(strategy: StrategyWithRules): { min: number; max: number } {
    const s = strategy;
    return {
        min: s.min_entry_price ?? 0,
        max: s.max_entry_price ?? 1,
    };
}

/** Rule-level coef/price only apply when explicitly narrowed (not 0–999 / 0–1). */
function isStrictOrderSize(strategy: StrategyWithRules): boolean {
    return strategy.strict_order_size === undefined ? true : Boolean(strategy.strict_order_size);
}

function maxDailyTradesPerEvent(strategy: StrategyWithRules): number {
    const value = strategy.max_daily_trades_per_event ?? 3;
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 3;
}

function strategyOptions(strategy: StrategyWithRules): Pick<StrategyResolveResult, 'strictOrderSize' | 'maxDailyTradesPerEvent'> {
    return {
        strictOrderSize: isStrictOrderSize(strategy),
        maxDailyTradesPerEvent: maxDailyTradesPerEvent(strategy),
    };
}

function strategyAllowedCategories(strategy: StrategyWithRules): string[] {
    return parseAllowedCategories(strategy.allowed_categories);
}

function categoryCandidates(ctx: StrategyTradeContext | undefined): string[] {
    if (!ctx) return [];
    return Array.from(new Set([
        ctx.marketCategory,
        ...(ctx.marketTags ?? []),
        ctx.sportLabel,
        ctx.betType,
        ctx.sportsMarketType,
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map(normalizeCategoryKey)
        .filter(Boolean)));
}

function categoryGate(
    strategy: StrategyWithRules,
    ctx: StrategyTradeContext | undefined,
    coefficient: number
): StrategyResolveResult | null {
    const allowed = strategyAllowedCategories(strategy);
    if (allowed.length === 0) return null;

    const candidates = categoryCandidates(ctx);
    if (candidates.some(c => allowed.includes(c))) return null;

    return {
        orderSizeUsd: 0,
        coefficient,
        skipped: true,
        skipReason: candidates.length > 0
            ? `category ${candidates.join(', ')} not allowed`
            : `category unknown (filter: ${allowed.join(', ')})`,
        ...strategyOptions(strategy),
    };
}

function countTradesForEventLastDay(accountId: string, conditionId: string): number {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const row = db.prepare(`
        SELECT COUNT(*) as c
        FROM trades
        WHERE account_id = ?
          AND lower(condition_id) = lower(?)
          AND entry_time >= ?
    `).get(accountId, conditionId, cutoff) as { c: number };
    return row.c ?? 0;
}

function ruleCoefMatches(rule: StrategyRule, coefficient: number): boolean {
    const rMin = rule.min_coefficient ?? 0;
    const rMax = rule.max_coefficient ?? 999;
    if (rMin <= 0 && rMax >= 999) return true;
    return coefficient <= 0 || (coefficient >= rMin && coefficient <= rMax);
}

function rulePriceMatches(rule: StrategyRule, price: number): boolean {
    const rMin = rule.min_entry_price ?? 0;
    const rMax = rule.max_entry_price ?? 1;
    if (rMin <= 0 && rMax >= 1) return true;
    return price <= 0 || (price >= rMin && price <= rMax);
}

export function calculateOrderSize(
    rules: StrategyRule[],
    tradeSizeUsd: number,
    tradePrice: number,
    defaultSize: number,
    strategyMinCoef = 0,
    strategyMaxCoef = 999,
    strategyMinPrice = 0,
    strategyMaxPrice = 1
): StrategyResolveResult {
    const coefficient = priceToCoefficient(tradePrice);
    const price = tradePrice > 0 ? tradePrice : 0;

    if (coefficient > 0 && (coefficient < strategyMinCoef || coefficient > strategyMaxCoef)) {
        return {
            orderSizeUsd: 0,
            coefficient,
            skipped: true,
            skipReason: `coefficient ${coefficient.toFixed(2)} outside range ${strategyMinCoef}–${strategyMaxCoef}`,
        };
    }

    if (price > 0 && (price < strategyMinPrice || price > strategyMaxPrice)) {
        return {
            orderSizeUsd: 0,
            coefficient,
            skipped: true,
            skipReason: `entry price ${price.toFixed(3)} outside range ${strategyMinPrice}–${strategyMaxPrice}`,
        };
    }

    const sorted = [...rules].sort((a, b) => a.priority - b.priority);
    for (const rule of sorted) {
        const notionalMatch = tradeSizeUsd >= rule.min_trade_size && tradeSizeUsd <= rule.max_trade_size;
        if (notionalMatch && ruleCoefMatches(rule, coefficient) && rulePriceMatches(rule, price)) {
            return { orderSizeUsd: rule.order_size_usd, coefficient, skipped: false };
        }
    }

    // No $ tier matched — use default_size (only if rules left a gap in ranges)
    if (defaultSize > 0) {
        return { orderSizeUsd: defaultSize, coefficient, skipped: false };
    }

    return {
        orderSizeUsd: 0,
        coefficient,
        skipped: true,
        skipReason: 'no matching rule and default_size is 0',
    };
}

function applyStrategyGates(
    strategy: StrategyWithRules,
    accountId: string,
    ctx: StrategyTradeContext | undefined,
    coefficient: number
): StrategyResolveResult | null {
    const maxAge = strategy.max_signal_age_ms ?? 0;
    if (maxAge > 0 && ctx?.signalLagMs != null && ctx.signalLagMs > maxAge) {
        return {
            orderSizeUsd: 0,
            coefficient,
            skipped: true,
            skipReason: `signal age ${(ctx.signalLagMs / 1000).toFixed(1)}s > max ${(maxAge / 1000).toFixed(0)}s`,
            ...strategyOptions(strategy),
        };
    }

    const cooldownMs = strategy.market_cooldown_ms ?? 0;
    if (ctx?.conditionId && isMarketOnCooldown(accountId, ctx.conditionId, cooldownMs)) {
        return {
            orderSizeUsd: 0,
            coefficient,
            skipped: true,
            skipReason: `market cooldown ${Math.round(cooldownMs / 60000)}min`,
            ...strategyOptions(strategy),
        };
    }

    const categoryResult = categoryGate(strategy, ctx, coefficient);
    if (categoryResult) return categoryResult;

    const maxDaily = maxDailyTradesPerEvent(strategy);
    if (ctx?.conditionId && maxDaily > 0) {
        const currentCount = countTradesForEventLastDay(accountId, ctx.conditionId);
        if (currentCount >= maxDaily) {
            return {
                orderSizeUsd: 0,
                coefficient,
                skipped: true,
                skipReason: `event trade limit ${currentCount}/${maxDaily} in 24h`,
                ...strategyOptions(strategy),
            };
        }
    }

    const phaseFilter = (strategy.match_phase_filter ?? 'all') as MatchPhaseFilter;
    if (phaseFilter !== 'all' && ctx?.matchPhase && ctx.matchPhase !== 'unknown' && ctx.matchPhase !== phaseFilter) {
        return {
            orderSizeUsd: 0,
            coefficient,
            skipped: true,
            skipReason: `match phase ${ctx.matchPhase} (filter: ${phaseFilter})`,
            ...strategyOptions(strategy),
        };
    }

    return null;
}

export function resolveStrategyForTrade(
    accountId: string,
    targetTradeSize: number,
    targetPrice: number,
    ctx?: StrategyTradeContext
): StrategyResolveResult {
    const targetNotionalUsd = Math.max(targetTradeSize * targetPrice, 0);
    const coefficient = priceToCoefficient(targetPrice);
    const strategy = getStrategyForAccount(accountId);
    if (!strategy) {
        return {
            orderSizeUsd: Math.min(1, targetNotionalUsd || 1),
            coefficient,
            skipped: false,
            strictOrderSize: true,
            maxDailyTradesPerEvent: 3,
        };
    }

    const gate = applyStrategyGates(strategy, accountId, ctx, coefficient);
    if (gate) return gate;

    const coefB = strategyCoefficientBounds(strategy);
    const priceB = strategyPriceBounds(strategy);
    return {
        ...calculateOrderSize(
            strategy.rules,
            targetNotionalUsd,
            targetPrice,
            strategy.default_size,
            coefB.min,
            coefB.max,
            priceB.min,
            priceB.max
        ),
        ...strategyOptions(strategy),
    };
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
        ...hydrateAllowedCategories(strategy),
        enabled: strategy.enabled === 1,
        rules,
    };
}

export function getAnyStrategyForAccount(accountId: string): StrategyWithRules | null {
    const strategy = db.prepare(
        'SELECT * FROM strategies WHERE account_id = ? LIMIT 1'
    ).get(accountId) as (Omit<StrategyWithRules, 'rules' | 'enabled'> & { enabled: number }) | undefined;
    if (!strategy) return null;
    const rules = db.prepare(
        'SELECT * FROM strategy_rules WHERE strategy_id = ? ORDER BY priority ASC'
    ).all(strategy.id) as StrategyRule[];
    return { ...hydrateAllowedCategories(strategy), enabled: strategy.enabled === 1, rules };
}

export function strategyHasCategoryFilter(accountId: string): boolean {
    const strategy = getStrategyForAccount(accountId);
    return Boolean(strategy && strategyAllowedCategories(strategy).length > 0);
}

export function createDefaultStrategy(accountId: string, strategyId: string, name = 'Default Strategy'): void {
    db.prepare(
        `INSERT OR IGNORE INTO strategies
        (id, account_id, name, enabled, default_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price, min_target_notional, max_target_notional, max_signal_age_ms, market_cooldown_ms, match_phase_filter, strict_order_size, max_daily_trades_per_event, allowed_categories)
        VALUES (?, ?, ?, 1, 1, 0, 999, 0, 1, 0, 999999, 30000, 900000, 'all', 1, 3, NULL)`
    ).run(strategyId, accountId, name);

    const existingRules = db.prepare(
        'SELECT 1 FROM strategy_rules WHERE strategy_id = ? LIMIT 1'
    ).get(strategyId);
    if (!existingRules) {
        resetStrategyRulesToDefaults(strategyId);
    }
}

/** Replace rules with standard $ tiers (micro → large). Keeps strategy-level coef/price filters. */
export function resetStrategyRulesToDefaults(strategyId: string): void {
    updateStrategyRules(
        strategyId,
        TIERED_SIZE_RULES.map(r => ({
            min_trade_size: r.min_trade_size,
            max_trade_size: r.max_trade_size,
            min_coefficient: 0,
            max_coefficient: 999,
            min_entry_price: 0,
            max_entry_price: 1,
            order_size_usd: r.order_size_usd,
            priority: r.priority,
        }))
    );
}

export function updateStrategyDefaultSize(strategyId: string, defaultSize: number): void {
    db.prepare('UPDATE strategies SET default_size = ? WHERE id = ?').run(defaultSize, strategyId);
}

export function updateStrategyRules(
    strategyId: string,
    rules: Array<{
        min_trade_size: number;
        max_trade_size: number;
        min_coefficient?: number;
        max_coefficient?: number;
        min_entry_price?: number;
        max_entry_price?: number;
        order_size_usd: number;
        priority: number;
    }>
): void {
    const deleteRules = db.prepare('DELETE FROM strategy_rules WHERE strategy_id = ?');
    const insertRule = db.prepare(
        `INSERT INTO strategy_rules
        (id, strategy_id, min_trade_size, max_trade_size, min_coefficient, max_coefficient, min_entry_price, max_entry_price, order_size_usd, priority)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
                r.min_coefficient ?? 0,
                r.max_coefficient ?? 999,
                r.min_entry_price ?? 0,
                r.max_entry_price ?? 1,
                r.order_size_usd,
                r.priority
            );
        }
    });

    transaction();
}

export function updateStrategyMeta(
    strategyId: string,
    data: {
        name?: string;
        enabled?: boolean;
        default_size?: number;
        min_coefficient?: number;
        max_coefficient?: number;
        min_entry_price?: number;
        max_entry_price?: number;
        min_target_notional?: number;
        max_target_notional?: number;
        max_signal_age_ms?: number;
        market_cooldown_ms?: number;
        match_phase_filter?: MatchPhaseFilter;
        strict_order_size?: boolean | number;
        max_daily_trades_per_event?: number;
        allowed_categories?: string[] | string | null;
    }
): void {
    const fields: string[] = [];
    const values: unknown[] = [];
    if (data.name !== undefined) { fields.push('name = ?'); values.push(data.name); }
    if (data.enabled !== undefined) { fields.push('enabled = ?'); values.push(data.enabled ? 1 : 0); }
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
    if (fields.length === 0) return;
    values.push(strategyId);
    db.prepare(`UPDATE strategies SET ${fields.join(', ')} WHERE id = ?`).run(...values);
}
