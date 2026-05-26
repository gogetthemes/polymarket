import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { recordPnl, calculateTradePnl } from '../core/pnl-engine';
import { priceToCoefficient } from '../core/odds';
import { resolveStrategyForTrade } from '../core/strategy-engine';
import { emitEvent } from '../api/websocket-server';
import type { Account, Trade } from '../db/types';

export interface PaperTradeInput {
    accountId: string;
    sourceWallet: string;
    asset: string;
    conditionId?: string;
    marketSlug?: string;
    market: string;
    outcome: string;
    side: 'BUY' | 'SELL';
    price: number;
    tradeSize: number;
    txHash?: string;
}

export async function executePaperTrade(input: PaperTradeInput): Promise<Trade | null> {
    const account = db.prepare('SELECT * FROM accounts WHERE id = ? AND is_active = 1').get(input.accountId) as
        (Omit<Account, 'source_wallets' | 'is_active'> & { source_wallets: string; is_active: number }) | undefined;

    if (!account) return null;

    const resolved = resolveStrategyForTrade(input.accountId, input.tradeSize, input.price);
    if (resolved.skipped || resolved.orderSizeUsd <= 0) return null;

    const orderSizeUsd = resolved.orderSizeUsd;
    const entryCoefficient = resolved.coefficient || priceToCoefficient(input.price);
    const tokens = orderSizeUsd / Math.max(input.price, 0.0001);

    if (input.side === 'BUY') {
        if (account.current_balance < orderSizeUsd) {
            console.log(`[Paper] Insufficient balance for account ${account.name}: need $${orderSizeUsd.toFixed(2)}, have $${account.current_balance.toFixed(2)}`);
            return null;
        }

        const tradeId = uuidv4();
        const now = new Date().toISOString();

        db.prepare(`
            INSERT INTO trades (id, account_id, source_wallet, asset, condition_id, market_slug, market, outcome, side, price, size, notional_value, entry_coefficient, status, entry_time, tx_hash, mode, end_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, 'paper', NULL)
        `).run(tradeId, input.accountId, input.sourceWallet, input.asset, input.conditionId ?? null, input.marketSlug ?? null, input.market, input.outcome,
            'BUY', input.price, tokens, orderSizeUsd, entryCoefficient, now, input.txHash ?? null);

        db.prepare('UPDATE accounts SET current_balance = current_balance - ? WHERE id = ?')
            .run(orderSizeUsd, input.accountId);

        recordPnl(input.accountId, tradeId, 0, 0);

        emitEvent({
            type: 'POSITION_OPENED',
            timestamp: now,
            data: { tradeId, accountId: input.accountId, market: input.market, price: input.price, size: tokens, mode: 'paper' },
        });

        const trade = db.prepare('SELECT * FROM trades WHERE id = ?').get(tradeId) as Trade;
        console.log(`[Paper] BUY | ${account.name} | ${input.market} | $${orderSizeUsd.toFixed(2)} @ ${input.price}`);
        return trade;
    }

    if (input.side === 'SELL') {
        return await closePaperPosition(input.accountId, input.asset, input.price);
    }

    return null;
}

export async function closePaperPosition(
    accountId: string,
    asset: string,
    exitPrice: number
): Promise<Trade | null> {
    const openTrades = db.prepare(
        "SELECT * FROM trades WHERE account_id = ? AND asset = ? AND status = 'OPEN' AND mode = 'paper' ORDER BY entry_time ASC"
    ).all(accountId, asset) as Trade[];

    if (openTrades.length === 0) return null;

    const now = new Date().toISOString();
    let lastClosed: Trade | null = null;
    let totalPnl = 0;

    for (const openTrade of openTrades) {
        const pnl = calculateTradePnl(openTrade, exitPrice);
        totalPnl += pnl;

        db.prepare(
            "UPDATE trades SET status = 'CLOSED', exit_time = ?, exit_price = ? WHERE id = ?"
        ).run(now, exitPrice, openTrade.id);

        db.prepare('UPDATE accounts SET current_balance = current_balance + ? WHERE id = ?')
            .run(openTrade.notional_value + pnl, accountId);

        recordPnl(accountId, openTrade.id, pnl, 0);

        emitEvent({
            type: 'POSITION_CLOSED',
            timestamp: now,
            data: { tradeId: openTrade.id, accountId, asset, exitPrice, pnl, mode: 'paper' },
        });

        lastClosed = db.prepare('SELECT * FROM trades WHERE id = ?').get(openTrade.id) as Trade;
    }

    emitEvent({
        type: 'PNL_UPDATED',
        timestamp: now,
        data: { accountId, realized_pnl: totalPnl },
    });

    emitEvent({
        type: 'BALANCE_UPDATED',
        timestamp: now,
        data: { accountId },
    });

    console.log(
        `[Paper] CLOSE ${openTrades.length} position(s) | accountId=${accountId} | asset=${asset.substring(0, 14)}... | ` +
        `PnL: ${totalPnl >= 0 ? '+' : ''}$${totalPnl.toFixed(4)}`
    );

    return lastClosed;
}

export function savePendingTrade(input: PaperTradeInput): void {
    const resolved = resolveStrategyForTrade(input.accountId, input.tradeSize, input.price);
    if (resolved.skipped || resolved.orderSizeUsd <= 0) return;
    const orderSizeUsd = resolved.orderSizeUsd;
    const tokens = orderSizeUsd / Math.max(input.price, 0.0001);

    const id = uuidv4();
    const now = new Date().toISOString();

    db.prepare(`
        INSERT INTO pending_trades (id, account_id, source_wallet, asset, condition_id, market, outcome, side, price, size, notional_value, tx_hash, mode, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.accountId, input.sourceWallet, input.asset, input.conditionId ?? null,
        input.market, input.outcome, input.side, input.price, tokens, orderSizeUsd,
        input.txHash ?? null, 'paper', now);

    console.log(`[Dashboard] Saved PENDING (insufficient paper balance) | ${input.market} | need $${orderSizeUsd.toFixed(2)}`);
}

export function processPendingTrades(): void {
    const pending = db.prepare('SELECT * FROM pending_trades WHERE mode = ? ORDER BY created_at ASC').all('paper') as Array<{
        id: string; account_id: string; source_wallet: string; asset: string; condition_id: string | null;
        market: string; outcome: string; side: string; price: number; size: number;
        notional_value: number; tx_hash: string | null;
    }>;

    if (pending.length === 0) return;

    for (const p of pending) {
        const account = db.prepare('SELECT current_balance FROM accounts WHERE id = ?').get(p.account_id) as { current_balance: number } | undefined;
        if (!account || account.current_balance < p.notional_value) continue;

        // Execute the pending trade
        void executePaperTrade({
            accountId: p.account_id,
            sourceWallet: p.source_wallet,
            asset: p.asset,
            conditionId: p.condition_id ?? undefined,
            market: p.market,
            outcome: p.outcome,
            side: p.side as 'BUY' | 'SELL',
            price: p.price,
            tradeSize: p.size,
            txHash: p.tx_hash ?? undefined,
        }).then(() => {
            db.prepare('DELETE FROM pending_trades WHERE id = ?').run(p.id);
        }).catch(() => {});
    }
}

export function getPaperPositions(accountId: string): Trade[] {
    return db.prepare(
        "SELECT * FROM trades WHERE account_id = ? AND status = 'OPEN' AND mode = 'paper' ORDER BY entry_time DESC"
    ).all(accountId) as Trade[];
}

export function resetPaperAccount(accountId: string): void {
    const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
        (Account & { is_active: number }) | undefined;
    if (!account) return;

    db.prepare("UPDATE trades SET status = 'CLOSED', exit_time = ?, exit_price = price WHERE account_id = ? AND status = 'OPEN'")
        .run(new Date().toISOString(), accountId);

    db.prepare('UPDATE accounts SET current_balance = initial_balance WHERE id = ?')
        .run(accountId);

    console.log(`[Paper] Reset account ${accountId} to initial balance`);
}
