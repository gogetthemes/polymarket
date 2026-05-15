#!/usr/bin/env ts-node
/**
 * Polymarket Copy Trade (WebSocket)
 * Receives target wallet trades via WebSocket → processTrade (shared core).
 * Same copy-trade logic as copytrade-api; only trade source differs.
 * Usage: npm run start
 */

import { approveUSDCAllowance, updateClobBalanceAllowance } from "./security/allowance";
import { getRealTimeDataClient } from "./providers/wssProvider";
import { getClobClient } from "./providers/clobclient";
import type { Message } from "@polymarket/real-time-data-client";
import { RealTimeDataClient } from "@polymarket/real-time-data-client";
import logger from "color-logger-console";
import { AssetType } from "@polymarket/clob-client-v2";
import type { TradePayload } from "./utils/types";
import { env, POLYMARKET_COLLATERAL_SHORT } from "./config/env";
import { displayWalletBalance, getAvailableBalance } from "./utils/balance";
import {
    processTrade,
    refreshCachedAvailableUsdc,
    loadProcessedTrades,
    getTargetWallets,
    getWalletOrderSize,
} from "./copy-trade/core";
import type { TradeForProcess } from "./copy-trade/core";
import { ensureDashboardAccounts, getAllAccounts } from "./services/wallet-service";
import { DB_PATH } from "./db/database";

import fs from "fs";


async function main() {
    logger.info("Starting Polymarket Copy Trade (WebSocket)");
    const enableCopyTrading = env.ENABLE_COPY_TRADING;
    const targetCount = getTargetWallets().length;
    const WALLET_ORDER_SIZE = getWalletOrderSize();

    if (enableCopyTrading && targetCount === 0) {
        console.log("No target wallets in src/config/config.json");
        process.exit(1);
    }

    const dryRun = env.DRY_RUN;
    console.log(dryRun ? "Starting WebSocket copy-trade bot (DRY RUN – no orders placed)..." : "Starting WebSocket copy-trade bot (LIVE – orders enabled)...");
    if (dryRun) console.log("⚠️  DRY_RUN=true: Only logging. Set DRY_RUN=false in .env to place real orders.");
    console.log(
        `  Order: ${env.ORDER_SIZE_IN_TOKENS ? "token amount" : `fixed ${POLYMARKET_COLLATERAL_SHORT} (config.json)`} | ` +
            `Wallets: ${targetCount} | Telegram: ${env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? "on" : "off"}`
    );

    loadProcessedTrades();

    const TARGET_WALLETS = getTargetWallets();
    const seeded = ensureDashboardAccounts(TARGET_WALLETS, {
        mode: env.DRY_RUN ? 'paper' : 'real',
        initial_balance: env.DRY_RUN ? 1000 : 0,
    });
    console.log(`📊 Dashboard DB: ${DB_PATH}`);
    if (seeded > 0) console.log(`📊 Dashboard: created ${seeded} account(s) for config wallets`);
    else console.log(`📊 Dashboard: ${getAllAccounts().length} account(s) ready`);

    let clobClient: Awaited<ReturnType<typeof getClobClient>> | null = null;
    if (enableCopyTrading) {
        try {
            clobClient = await getClobClient();
        } catch (e) {
            console.error("Fatal: could not load or create CLOB API credentials.", e);
            process.exit(1);
        }
        await displayWalletBalance(clobClient);
        if (!env.DRY_RUN) {
            await approveUSDCAllowance();
            // await updateClobBalanceAllowance();
        } else {
            console.log("DRY_RUN=true → skipping approvals and allowances");
        }
        if (env.ORDER_SIZE_IN_TOKENS) {
            await refreshCachedAvailableUsdc(clobClient);
            setInterval(async () => {
                try {
                    if (clobClient) await refreshCachedAvailableUsdc(clobClient);
                } catch (_) {}
            }, 150 * 1000);
        }
    }

    const onMessage = async (_c: RealTimeDataClient, message: Message): Promise<void> => {
        // Log ALL WebSocket data to verify connection
    
        if (message.topic !== "activity" || message.type !== "trades") return;
        const payload = message.payload as TradePayload;
    
        const wallet = payload.proxyWallet?.toLowerCase();
    
        if (!wallet || !(wallet in WALLET_ORDER_SIZE) || WALLET_ORDER_SIZE[wallet] <= 0) return;
    
        // ✅ ДОБАВЛЕНО: лог всех трейдов в файл
        fs.appendFileSync(
            "trades.log",
            JSON.stringify(payload) + "\n"
        );
    
        console.log(`[WS] topic=${message.topic} type=${message.type} payload=${JSON.stringify(message.payload)}`);
    
        const tReceived = Date.now();
        console.log(`📥 Trade received | ${payload.side} ${payload.title || payload.slug} | $${payload.price} | wallet: ${wallet.substring(0, 10)}...`);
    
        const trade: TradeForProcess = {
            asset: payload.asset,
            conditionId: payload.conditionId,
            eventSlug: payload.eventSlug,
            outcome: payload.outcome,
            outcomeIndex: payload.outcomeIndex ?? 0,
            price: payload.price ?? 0,
            proxyWallet: payload.proxyWallet,
            side: payload.side,
            size: payload.size,
            slug: payload.slug,
            timestamp: payload.timestamp,
            title: payload.title,
            transactionHash: payload.transactionHash,
            sourceWallet: payload.proxyWallet,
        };
    
        try {
            await processTrade(trade);
        } catch (err) {
            console.log("Copy trade error", err);
        }
    };

    const onConnect = (client: RealTimeDataClient): void => {
        console.log("WebSocket connected");
        client.subscribe({ subscriptions: [{ topic: "activity", type: "trades" }] });
    };

    getRealTimeDataClient({ onMessage, onConnect }).connect();
    console.log("Bot running (WebSocket)\n");
}

main().catch((e) => {
    console.log("Fatal", e);
    process.exit(1);
});
