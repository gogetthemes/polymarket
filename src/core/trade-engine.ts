import { resolveAccountsForCopiedTrade } from '../services/wallet-service';
import { closePaperPosition, savePendingTrade } from '../services/paper-trading';
import { closeRealTrade } from '../services/real-trading';
import { mirrorCopiedTradeDetailed, type MirrorTradeInput, type MirrorTradeResult } from '../services/dashboard-mirror';
import { emitEvent } from '../api/websocket-server';
import db from '../db/database';

export type IncomingTrade = MirrorTradeInput;

export interface LiveOrderRequest {
    accountId: string;
    accountName: string;
    sourceWallet: string;
    asset: string;
    conditionId?: string;
    orderSizeUsd: number;
    strictOrderSize: boolean;
    maxDailyTradesPerEvent: number;
    strategyResult: MirrorTradeResult;
}

export interface HandleIncomingTradeResult {
    totalSaved: number;
    paperSaved: number;
    realSaved: number;
    paperPending: number;
    liveOrders: LiveOrderRequest[];
}

function emptyResult(): HandleIncomingTradeResult {
    return {
        totalSaved: 0,
        paperSaved: 0,
        realSaved: 0,
        paperPending: 0,
        liveOrders: [],
    };
}

export async function handleIncomingTradeDetailed(trade: IncomingTrade): Promise<HandleIncomingTradeResult> {
    // resolveAccountsForCopiedTrade reads config.json directly — no circular import with copy-trade/core
    const accounts = resolveAccountsForCopiedTrade(trade.sourceWallet);
    if (accounts.length === 0) {
        console.error(
            `[Dashboard] TRADE NOT SAVED — no active account for source_wallet ${trade.sourceWallet}. ` +
            `Add this address to «Target Wallets» on the account in dashboard and restart copytrade.`
        );
        return emptyResult();
    }

    const market = trade.market || trade.title || trade.eventSlug || trade.conditionId?.substring(0, 20) || 'Unknown market';
    const now = new Date().toISOString();
    const result = emptyResult();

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
            // Dedup — skip if same txHash already saved for this account
            if (trade.txHash) {
                const exists = db.prepare(
                    'SELECT 1 FROM trades WHERE account_id = ? AND tx_hash = ? AND asset = ? LIMIT 1'
                ).get(account.id, trade.txHash, trade.asset);
                if (exists) continue;
            }

            if (trade.side === 'SELL') {
                if (account.mode === 'paper') {
                    const closed = await closePaperPosition(account.id, trade.asset, trade.price);
                    if (closed) {
                        result.totalSaved++;
                        result.paperSaved++;
                        console.log(`[Dashboard] Saved SELL (paper) | ${market.substring(0, 40)} | account=${account.name}`);
                    }
                } else {
                    const closedReal = await closeRealTrade(account.id, trade.asset, trade.price, trade.txHash);
                    if (closedReal) {
                        result.totalSaved++;
                        result.realSaved++;
                        console.log(`[Dashboard] Saved SELL (real) | ${market.substring(0, 40)} | account=${account.name}`);
                    }
                }
                continue;
            }

            const inserted = await mirrorCopiedTradeDetailed(account.id, account.mode, {
                ...trade,
                marketSlug: trade.marketSlug,
                timestamp: trade.timestamp,
                sport: trade.sport,
                sportTitle: trade.sportTitle,
                league: trade.league,
                marketType: trade.marketType,
            }, market);
            if (inserted.inserted) {
                result.totalSaved++;
                if (account.mode === 'paper') {
                    result.paperSaved++;
                } else {
                    result.realSaved++;
                    result.liveOrders.push({
                        accountId: account.id,
                        accountName: account.name,
                        sourceWallet: trade.sourceWallet,
                        asset: trade.asset,
                        conditionId: trade.conditionId,
                        orderSizeUsd: inserted.orderSizeUsd,
                        strictOrderSize: inserted.strictOrderSize ?? true,
                        maxDailyTradesPerEvent: inserted.maxDailyTradesPerEvent ?? 3,
                        strategyResult: inserted,
                    });
                }
                console.log(`[Dashboard] Saved OPEN | ${market.substring(0, 40)} | account=${account.name}`);
            } else if (inserted.pending && account.mode === 'paper') {
                result.paperPending++;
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
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[Dashboard] INSERT FAILED account=${account.name}: ${msg}`);
        }
    }

    return result;
}

export async function handleIncomingTrade(trade: IncomingTrade): Promise<number> {
    const result = await handleIncomingTradeDetailed(trade);
    return result.totalSaved;
}

export async function handleTradeClose(
    sourceWallet: string,
    asset: string,
    exitPrice: number,
    txHash?: string
): Promise<void> {
    const accounts = resolveAccountsForCopiedTrade(sourceWallet);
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
