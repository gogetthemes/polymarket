import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { recordPnl } from '../core/pnl-engine';
import { priceToCoefficient } from '../core/odds';
import { resolveStrategyForTrade } from '../core/strategy-engine';
import { emitEvent } from '../api/websocket-server';
import type { Trade } from '../db/types';

export interface RealTradeInput {
    accountId: string;
    sourceWallet: string;
    asset: string;
    market: string;
    outcome: string;
    side: 'BUY' | 'SELL';
    price: number;
    tradeSize: number;
    txHash?: string;
    conditionId?: string;
    marketSlug?: string;
    eventSlug?: string;
    outcomeIndex?: number;
}

export async function recordRealTrade(input: RealTradeInput, status: 'EXECUTED' | 'OPEN' = 'OPEN'): Promise<Trade> {
    const resolved = resolveStrategyForTrade(input.accountId, input.tradeSize, input.price);
    const orderSizeUsd = resolved.skipped ? 0 : resolved.orderSizeUsd;
    const entryCoefficient = resolved.coefficient || priceToCoefficient(input.price);

    const tokens = input.side === 'BUY'
        ? orderSizeUsd / Math.max(input.price, 0.0001)
        : input.tradeSize;

    const tradeId = uuidv4();
    const now = new Date().toISOString();

    db.prepare(`
        INSERT INTO trades (id, account_id, source_wallet, asset, condition_id, market_slug, market, outcome, side, price, size, notional_value, entry_coefficient, status, entry_time, tx_hash, mode, end_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'real', NULL)
    `).run(
        tradeId, input.accountId, input.sourceWallet, input.asset, input.conditionId ?? null, input.marketSlug ?? null,
        input.market, input.outcome, input.side, input.price,
        tokens, orderSizeUsd, entryCoefficient, status, now, input.txHash ?? null
    );

    recordPnl(input.accountId, tradeId, 0, 0);

    emitEvent({
        type: status === 'OPEN' ? 'POSITION_OPENED' : 'TRADE_EXECUTED',
        timestamp: now,
        data: { tradeId, accountId: input.accountId, market: input.market, price: input.price, size: tokens, mode: 'real' },
    });

    return db.prepare('SELECT * FROM trades WHERE id = ?').get(tradeId) as Trade;
}

export async function closeRealTrade(
    accountId: string,
    asset: string,
    exitPrice: number,
    txHash?: string
): Promise<Trade | null> {
    const openTrades = db.prepare(
        "SELECT * FROM trades WHERE account_id = ? AND asset = ? AND status = 'OPEN' AND mode = 'real' ORDER BY entry_time ASC"
    ).all(accountId, asset) as Trade[];

    if (openTrades.length === 0) return null;

    const now = new Date().toISOString();
    let lastClosed: Trade | null = null;
    let totalPnl = 0;

    for (const openTrade of openTrades) {
        const pnl = exitPrice > 0
            ? (openTrade.side === 'BUY' ? (exitPrice - openTrade.price) * openTrade.size : (openTrade.price - exitPrice) * openTrade.size)
            : 0;
        totalPnl += pnl;

        db.prepare("UPDATE trades SET status = 'CLOSED', exit_time = ?, exit_price = ?, tx_hash = COALESCE(?, tx_hash) WHERE id = ?")
            .run(now, exitPrice, txHash ?? null, openTrade.id);

        recordPnl(accountId, openTrade.id, pnl, 0);

        emitEvent({
            type: 'POSITION_CLOSED',
            timestamp: now,
            data: { tradeId: openTrade.id, accountId, asset, exitPrice, pnl, mode: 'real' },
        });

        lastClosed = db.prepare('SELECT * FROM trades WHERE id = ?').get(openTrade.id) as Trade;
    }

    emitEvent({ type: 'PNL_UPDATED', timestamp: now, data: { accountId, realized_pnl: totalPnl } });

    return lastClosed;
}

export function updateTradeStatus(tradeId: string, status: Trade['status']): void {
    db.prepare("UPDATE trades SET status = ? WHERE id = ?").run(status, tradeId);
}
