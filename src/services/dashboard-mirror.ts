/**
 * Mirror target-wallet trades into dashboard SQLite.
 * Order size follows account Strategy rules (NOT the target's full stake).
 */
import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { recordPnl } from '../core/pnl-engine';
import { priceToCoefficient } from '../core/odds';
import { resolveStrategyForTrade, strategyHasCategoryFilter } from '../core/strategy-engine';
import { emitEvent } from '../api/websocket-server';
import { enrichTradeMetadata, enrichTradeMetadataSync } from './trade-metadata';
import { markMarketEntered } from './market-cooldown';
import type { AccountMode } from '../db/types';

export interface MirrorTradeInput {
    sourceWallet: string;
    asset: string;
    conditionId?: string;
    market?: string;
    outcome?: string;
    side: 'BUY' | 'SELL';
    price: number;
    size: number;
    txHash?: string;
    eventSlug?: string;
    title?: string;
    marketSlug?: string;
    timestamp?: number;
    sport?: string;
    sportTitle?: string;
    league?: string;
    marketType?: string;
}

export interface MirrorTradeResult {
    accountId: string;
    mode: AccountMode;
    inserted: boolean;
    pending: boolean;
    skipped: boolean;
    orderSizeUsd: number;
    tokens: number;
    price: number;
    tradeId?: string;
    skipReason?: string;
    strictOrderSize?: boolean;
    maxDailyTradesPerEvent?: number;
}

export async function mirrorCopiedTradeDetailed(
    accountId: string,
    mode: AccountMode,
    trade: MirrorTradeInput,
    market: string
): Promise<MirrorTradeResult> {
    const empty = (skipReason?: string, pending = false): MirrorTradeResult => ({
        accountId,
        mode,
        inserted: false,
        pending,
        skipped: !pending,
        orderSizeUsd: 0,
        tokens: 0,
        price: Math.max(trade.price || 0, 0.0001),
        skipReason,
        strictOrderSize: true,
        maxDailyTradesPerEvent: 3,
    });

    if (trade.txHash) {
        const exists = db.prepare(
            'SELECT 1 FROM trades WHERE account_id = ? AND tx_hash = ? AND asset = ? LIMIT 1'
        ).get(accountId, trade.txHash, trade.asset);
        if (exists) return empty('duplicate tx/asset');
    }

    const price = Math.max(trade.price || 0, 0.0001);
    const syncMeta = enrichTradeMetadataSync({
        title: trade.title,
        outcome: trade.outcome,
        slug: trade.marketSlug,
        eventSlug: trade.eventSlug,
        timestamp: trade.timestamp,
        sport: trade.sport,
        sportTitle: trade.sportTitle,
        league: trade.league,
        marketType: trade.marketType,
    } as any);
    const needsCategory = strategyHasCategoryFilter(accountId);
    const meta = needsCategory
        ? await enrichTradeMetadata({
            title: trade.title,
            outcome: trade.outcome,
            slug: trade.marketSlug,
            eventSlug: trade.eventSlug,
            conditionId: trade.conditionId,
            asset: trade.asset,
            timestamp: trade.timestamp,
            sport: trade.sport,
            sportTitle: trade.sportTitle,
            league: trade.league,
            marketType: trade.marketType,
        } as any).catch(() => syncMeta)
        : syncMeta;
    if (!needsCategory) {
        void enrichTradeMetadata({
            title: trade.title,
            outcome: trade.outcome,
            slug: trade.marketSlug,
            eventSlug: trade.eventSlug,
            conditionId: trade.conditionId,
            asset: trade.asset,
            timestamp: trade.timestamp,
            sport: trade.sport,
            sportTitle: trade.sportTitle,
            league: trade.league,
            marketType: trade.marketType,
        } as any);
    }

    const resolved = resolveStrategyForTrade(accountId, trade.size || 0, trade.price || 0, {
        signalLagMs: meta.signal_lag_ms,
        matchPhase: meta.match_phase,
        conditionId: trade.conditionId,
        marketCategory: meta.market_category,
        marketTags: meta.market_tags,
        sportLabel: meta.sport_label,
        betType: meta.bet_type,
        sportsMarketType: meta.sports_market_type,
    });

    if (resolved.skipped || resolved.orderSizeUsd <= 0) {
        console.log(
            `[Dashboard] SKIP trade (strategy) | coef=${resolved.coefficient.toFixed(2)} | ${resolved.skipReason ?? 'filtered'} | ${market.substring(0, 35)}`
        );
        return {
            ...empty(resolved.skipReason ?? 'strategy filtered'),
            orderSizeUsd: resolved.orderSizeUsd,
            strictOrderSize: resolved.strictOrderSize,
            maxDailyTradesPerEvent: resolved.maxDailyTradesPerEvent,
        };
    }

    const orderSizeUsd = resolved.orderSizeUsd;
    const entryCoefficient = resolved.coefficient || priceToCoefficient(price);
    const tokens = orderSizeUsd / price;

    // Paper: cap by balance; skip if nothing left
    if (mode === 'paper') {
        const account = db.prepare(
            'SELECT name, current_balance FROM accounts WHERE id = ? AND is_active = 1'
        ).get(accountId) as { name: string; current_balance: number } | undefined;
        if (!account) return empty('inactive or missing account');
        if (account.current_balance < orderSizeUsd) {
            console.log(
                `[Dashboard] Insufficient paper balance for "${account.name}": need $${orderSizeUsd.toFixed(2)}, ` +
                `have $${account.current_balance.toFixed(2)} (target trade ~$${(trade.size * trade.price).toFixed(0)})`
            );
            return {
                accountId,
                mode,
                inserted: false,
                pending: true,
                skipped: false,
                orderSizeUsd,
                tokens,
                price,
                skipReason: 'insufficient paper balance',
            };
        }
    }

    const tradeId = uuidv4();
    const now = new Date().toISOString();

    db.prepare(`
        INSERT INTO trades (
            id, account_id, source_wallet, asset, condition_id, market_slug, market, outcome,
            side, price, size, notional_value, entry_coefficient, status, entry_time, tx_hash, mode, end_date,
            match_phase, total_side, total_line, bet_type, sports_market_type, sport_label, market_category, market_tags, signal_lag_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        tradeId,
        accountId,
        trade.sourceWallet,
        trade.asset,
        trade.conditionId ?? null,
        trade.marketSlug ?? null,
        market,
        trade.outcome ?? '',
        trade.side,
        price,
        tokens,
        orderSizeUsd,
        entryCoefficient,
        now,
        trade.txHash ?? null,
        mode,
        meta.match_phase,
        meta.total_side,
        meta.total_line,
        meta.bet_type,
        meta.sports_market_type,
        meta.sport_label,
        meta.market_category,
        JSON.stringify(meta.market_tags ?? []),
        meta.signal_lag_ms
    );

    if (trade.conditionId) {
        markMarketEntered(accountId, trade.conditionId);
    }

    if (mode === 'paper' && orderSizeUsd > 0) {
        db.prepare('UPDATE accounts SET current_balance = current_balance - ? WHERE id = ?')
            .run(orderSizeUsd, accountId);
    }

    recordPnl(accountId, tradeId, 0, 0);

    const targetNotional = (trade.size || 0) * (trade.price || 0);
    if (targetNotional > orderSizeUsd * 1.5) {
        console.log(
            `[Dashboard] BUY $${orderSizeUsd.toFixed(2)} @ coef ${entryCoefficient.toFixed(2)} | target ~$${targetNotional.toFixed(0)} | ${market.substring(0, 35)}`
        );
    }

    emitEvent({
        type: 'POSITION_OPENED',
        timestamp: now,
        data: {
            tradeId,
            accountId,
            market,
            side: trade.side,
            price,
            size: tokens,
            orderSizeUsd,
            mode,
            sourceWallet: trade.sourceWallet,
        },
    });

    return {
        accountId,
        mode,
        inserted: true,
        pending: false,
        skipped: false,
        orderSizeUsd,
        tokens,
        price,
        tradeId,
        strictOrderSize: resolved.strictOrderSize ?? true,
        maxDailyTradesPerEvent: resolved.maxDailyTradesPerEvent ?? 3,
    };
}

export function mirrorCopiedTrade(
    accountId: string,
    mode: AccountMode,
    trade: MirrorTradeInput,
    market: string
): boolean | null {
    const result = mirrorCopiedTradeDetailedSync(accountId, mode, trade, market);
    if (result.inserted) return true;
    if (result.pending) return null;
    return false;
}

function mirrorCopiedTradeDetailedSync(
    accountId: string,
    mode: AccountMode,
    trade: MirrorTradeInput,
    market: string
): MirrorTradeResult {
    const empty = (skipReason?: string, pending = false): MirrorTradeResult => ({
        accountId,
        mode,
        inserted: false,
        pending,
        skipped: !pending,
        orderSizeUsd: 0,
        tokens: 0,
        price: Math.max(trade.price || 0, 0.0001),
        skipReason,
        strictOrderSize: true,
        maxDailyTradesPerEvent: 3,
    });
    if (trade.txHash) {
        const exists = db.prepare(
            'SELECT 1 FROM trades WHERE account_id = ? AND tx_hash = ? AND asset = ? LIMIT 1'
        ).get(accountId, trade.txHash, trade.asset);
        if (exists) return empty('duplicate tx/asset');
    }
    const price = Math.max(trade.price || 0, 0.0001);
    const meta = enrichTradeMetadataSync({
        title: trade.title,
        outcome: trade.outcome,
        slug: trade.marketSlug,
        eventSlug: trade.eventSlug,
        timestamp: trade.timestamp,
        sport: trade.sport,
        sportTitle: trade.sportTitle,
        league: trade.league,
        marketType: trade.marketType,
    } as any);
    const resolved = resolveStrategyForTrade(accountId, trade.size || 0, trade.price || 0, {
        signalLagMs: meta.signal_lag_ms,
        matchPhase: meta.match_phase,
        conditionId: trade.conditionId,
        marketCategory: meta.market_category,
        marketTags: meta.market_tags,
        sportLabel: meta.sport_label,
        betType: meta.bet_type,
        sportsMarketType: meta.sports_market_type,
    });
    if (resolved.skipped || resolved.orderSizeUsd <= 0) {
        return {
            ...empty(resolved.skipReason ?? 'strategy filtered'),
            orderSizeUsd: resolved.orderSizeUsd,
            strictOrderSize: resolved.strictOrderSize,
            maxDailyTradesPerEvent: resolved.maxDailyTradesPerEvent,
        };
    }
    const orderSizeUsd = resolved.orderSizeUsd;
    const entryCoefficient = resolved.coefficient || priceToCoefficient(price);
    const tokens = orderSizeUsd / price;
    const tradeId = uuidv4();
    const now = new Date().toISOString();
    db.prepare(`
        INSERT INTO trades (
            id, account_id, source_wallet, asset, condition_id, market_slug, market, outcome,
            side, price, size, notional_value, entry_coefficient, status, entry_time, tx_hash, mode, end_date,
            match_phase, total_side, total_line, bet_type, sports_market_type, sport_label, market_category, market_tags, signal_lag_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        tradeId,
        accountId,
        trade.sourceWallet,
        trade.asset,
        trade.conditionId ?? null,
        trade.marketSlug ?? null,
        market,
        trade.outcome ?? '',
        trade.side,
        price,
        tokens,
        orderSizeUsd,
        entryCoefficient,
        now,
        trade.txHash ?? null,
        mode,
        meta.match_phase,
        meta.total_side,
        meta.total_line,
        meta.bet_type,
        meta.sports_market_type,
        meta.sport_label,
        meta.market_category,
        JSON.stringify(meta.market_tags ?? []),
        meta.signal_lag_ms
    );
    return {
        accountId,
        mode,
        inserted: true,
        pending: false,
        skipped: false,
        orderSizeUsd,
        tokens,
        price,
        tradeId,
        strictOrderSize: resolved.strictOrderSize ?? true,
        maxDailyTradesPerEvent: resolved.maxDailyTradesPerEvent ?? 3,
    };
}
