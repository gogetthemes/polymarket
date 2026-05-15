import { getAllAccounts, getAccountsForSourceWallet } from '../../services/wallet-service';
import { env } from '../../config/env';
import { executePaperTrade, closePaperPosition, savePendingTrade } from '../../services/paper-trading';
import { recordRealTrade, closeRealTrade } from '../../services/real-trading';
import { emitEvent } from '../../api/websocket-server';
import db from '../../db/database';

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
    if (!trade.sourceWallet) {
        console.error(`[TradeEngine] No sourceWallet provided - cannot process trade`);
        return;
    }

    // Нормализуем адрес: trim и lowercase
    const normalizedSourceWallet = trade.sourceWallet.trim().toLowerCase();
    
    let accounts = getAccountsForSourceWallet(normalizedSourceWallet);

    // Auto-create dashboard account for this target wallet if missing
    if (accounts.length === 0 && normalizedSourceWallet) {
        console.log(`[TradeEngine] No active accounts found for source_wallet ${normalizedSourceWallet}`);
        console.log(`[TradeEngine] Attempting to auto-create account...`);
        
        const { ensureDashboardAccounts } = await import('../../services/wallet-service');
        const seeded = ensureDashboardAccounts([normalizedSourceWallet], {
            mode: env.DRY_RUN ? 'paper' : 'real',
            initial_balance: env.DRY_RUN ? 1000 : 0,
        });
        
        if (seeded > 0) {
            console.log(`[TradeEngine] ✅ Auto-created account for source_wallet ${normalizedSourceWallet}`);
        }
        
        accounts = getAccountsForSourceWallet(normalizedSourceWallet);
    }

    if (accounts.length === 0) {
        console.error(
            `[TradeEngine] ❌ NO ACTIVE ACCOUNT for source_wallet: ${normalizedSourceWallet}\n` +
            `[TradeEngine] Trade WILL NOT BE SAVED to database.\n` +
            `[TradeEngine] SOLUTION:\n` +
            `[TradeEngine]   1. Open dashboard at http://localhost:3001\n` +
            `[TradeEngine]   2. Create new Account\n` +
            `[TradeEngine]   3. In "Target Wallets to Copy" field, add: ${normalizedSourceWallet}\n` +
            `[TradeEngine]   4. Save account\n` +
            `[TradeEngine]   5. Or ensure config.json has this wallet and restart bot`
        );
        return;
    }

    const market = trade.market || trade.title || trade.eventSlug || trade.conditionId?.substring(0, 20) || '';
    const now = new Date().toISOString();

    console.log(`[TradeEngine] Processing trade for ${accounts.length} account(s)`);
    console.log(`[TradeEngine]   Market: ${market}`);
    console.log(`[TradeEngine]   Side: ${trade.side}`);
    console.log(`[TradeEngine]   Price: ${trade.price}`);
    console.log(`[TradeEngine]   Size: ${trade.size}`);

    emitEvent({
        type: 'TRADE_RECEIVED',
        timestamp: now,
        data: {
            sourceWallet: normalizedSourceWallet,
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
                if (exists) {
                    console.log(`[TradeEngine] ⊘ Skipping duplicate txHash for account ${account.name}`);
                    continue;
                }
            }

            if (account.mode === 'paper') {
                if (trade.side === 'BUY') {
                    const result = await executePaperTrade({
                        accountId: account.id,
                        sourceWallet: normalizedSourceWallet,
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
                        console.log(`[TradeEngine] ✅ Saved OPEN paper trade | account="${account.name}" | ${market.substring(0, 40)}`);
                    } else if (result === null) {
                        console.log(`[TradeEngine] ⏳ Saved PENDING trade (insufficient balance) | account="${account.name}"`);
                        savePendingTrade({
                            accountId: account.id,
                            sourceWallet: normalizedSourceWallet,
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
                // Real trading
                const result = await recordRealTrade({
                    accountId: account.id,
                    sourceWallet: normalizedSourceWallet,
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
                console.log(`[TradeEngine] ✅ Saved ${trade.side} real trade | account="${account.name}" | ${market.substring(0, 40)}`);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[TradeEngine] ❌ Error processing trade for account ${account.id}: ${msg}`);
        }
    }
}

export async function handleTradeClose(
    sourceWallet: string,
    asset: string,
    exitPrice: number,
    txHash?: string
): Promise<void> {
    if (!sourceWallet) {
        console.error(`[TradeEngine] No sourceWallet provided for trade close`);
        return;
    }

    const normalizedSourceWallet = sourceWallet.trim().toLowerCase();
    const accounts = getAccountsForSourceWallet(normalizedSourceWallet);

    if (accounts.length === 0) {
        console.warn(`[TradeEngine] No accounts found for source_wallet: ${normalizedSourceWallet} - cannot close trade`);
        return;
    }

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
