import { getAccountsForSourceWallet, ensureDashboardAccounts } from '../services/wallet-service';
import { env } from '../config/env';
import { executePaperTrade, closePaperPosition, savePendingTrade } from '../services/paper-trading';
import { recordRealTrade, closeRealTrade } from '../services/real-trading';
import { emitEvent } from '../api/websocket-server';
import db from '../db/database';

export interface IncomingTrade {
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
}

export async function handleIncomingTrade(trade: IncomingTrade): Promise<void> {
    let accounts = getAccountsForSourceWallet(trade.sourceWallet);

    // Auto-create dashboard account for this target wallet if missing
    if (accounts.length === 0 && trade.sourceWallet) {
        const seeded = ensureDashboardAccounts([trade.sourceWallet], {
            mode: env.DRY_RUN ? 'paper' : 'real',
            initial_balance: env.DRY_RUN ? 1000 : 0,
        });
        if (seeded > 0) {
            console.log(`[Dashboard] Auto-created account for source_wallet ${trade.sourceWallet}`);
        }
        accounts = getAccountsForSourceWallet(trade.sourceWallet);
    }

    if (accounts.length === 0) {
        console.warn(
            `[Dashboard] No active account for source_wallet ${trade.sourceWallet} — trade NOT saved. ` +
            `Add this address in Accounts → Source wallets (must match config.json).`
        );
        return;
    }

    const market = trade.market || trade.title || trade.eventSlug || trade.conditionId?.substring(0, 20) || '';
    const now = new Date().toISOString();

    emitEvent({
        type: 'TRADE_RECEIVED',
        timestamp: now,
        data: {
            sourceWallet: trade.sourceWallet,
            asset: trade.asset,
            market,
            side: trade.side,
            price: trade.price,
            size: trade.size,
            affected_accounts: accounts.length,
        },
    });

    for (const account of accounts) {
        try {
            // Dedup: skip if this txHash already recorded for this account
            if (trade.txHash) {
                const exists = db.prepare(
                    'SELECT 1 FROM trades WHERE account_id = ? AND tx_hash = ? LIMIT 1'
                ).get(account.id, trade.txHash);
                if (exists) continue;
            }

            if (account.mode === 'paper') {
                if (trade.side === 'BUY') {
                    const result = await executePaperTrade({
                        accountId: account.id,
                        sourceWallet: trade.sourceWallet,
                        asset: trade.asset,
                        conditionId: trade.conditionId,
                        marketSlug: trade.marketSlug,
                        market,
                        outcome: trade.outcome ?? '',
                        side: 'BUY',
                        price: trade.price,
                        tradeSize: trade.size,
                        txHash: trade.txHash,
                    });
                    if (result) {
                        console.log(`[Dashboard] Saved OPEN paper trade | ${trade.market?.substring(0, 40)} | account=${account.name}`);
                    } else if (result === null) {
                        savePendingTrade({
                            accountId: account.id,
                            sourceWallet: trade.sourceWallet,
                            asset: trade.asset,
                            conditionId: trade.conditionId,
                            marketSlug: trade.marketSlug,
                            market,
                            outcome: trade.outcome ?? '',
                            side: 'BUY',
                            price: trade.price,
                            tradeSize: trade.size,
                            txHash: trade.txHash,
                        });
                    }
                } else if (trade.side === 'SELL') {
                    await closePaperPosition(account.id, trade.asset, trade.price);
                }
            } else {
                await recordRealTrade({
                    accountId: account.id,
                    sourceWallet: trade.sourceWallet,
                    asset: trade.asset,
                    market,
                    marketSlug: trade.marketSlug,
                    outcome: trade.outcome ?? '',
                    side: trade.side,
                    price: trade.price,
                    tradeSize: trade.size,
                    txHash: trade.txHash,
                    conditionId: trade.conditionId,
                    eventSlug: trade.eventSlug,
                });
                console.log(`[Dashboard] Saved ${trade.side} real trade | ${trade.market?.substring(0, 40)} | account=${account.name}`);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[TradeEngine] Error processing trade for account ${account.id}: ${msg}`);
        }
    }
}

export async function handleTradeClose(
    sourceWallet: string,
    asset: string,
    exitPrice: number,
    txHash?: string
): Promise<void> {
    const accounts = getAccountsForSourceWallet(sourceWallet);

    for (const account of accounts) {
        try {
            if (account.mode === 'paper') {
                await closePaperPosition(account.id, asset, exitPrice);
            } else {
                await closeRealTrade(account.id, asset, exitPrice, txHash);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[TradeEngine] Error closing trade for account ${account.id}: ${msg}`);
        }
    }
}
