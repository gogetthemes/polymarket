#!/usr/bin/env ts-node
/**
 * Polymarket Copy Trade (API polling)
 * Fetches target wallet trades via Polymarket Activity API → processTrade (shared core).
 * Usage: npm run copytrade-api
 */

import { writeFileSync, existsSync } from "fs";
import { AssetType, Chain } from "@polymarket/clob-client-v2";
import type { ClobClient } from "@polymarket/clob-client-v2";
import { getClobClient } from "./providers/clobclient";
import logger from "./logger";
import { approveUSDCAllowance, updateClobBalanceAllowance } from "./security/allowance";
import { displayWalletBalance, getAvailableBalance } from "./utils/balance";
import { env, POLYMARKET_COLLATERAL_SHORT, signatureTypeLabel, walletProviderLabel } from "./config/env";
import {
    processTrade,
    refreshCachedAvailableUsdc,
    loadProcessedTrades,
    getTargetWallets,
    reloadWalletsFromDashboard,
    convertToTradePayload,
    getStats,
    LOG_FILE,
    logToFile,
    runPendingBuyCheck,
} from "./copy-trade/core";
import { runRiskCheck } from "./copy-trade/risk-manager";
import { getAllAccounts } from "./services/wallet-service";
import { getSignerEoaAddress } from "./services/balance-sync";
import { getPolymarketProxyWalletAddress } from "./utils/proxyWallet";
import { DB_PATH } from "./db/database";
import { startMarketResolver } from "./services/market-resolver";

const POLL_INTERVAL_MS = env.POLL_INTERVAL_MS;

const HEARTBEAT_PATH = env.HEARTBEAT_PATH;

let heartbeatStartedAt = Date.now();

function writeHeartbeat() {
    try {
        writeFileSync(HEARTBEAT_PATH, JSON.stringify({
            ts: Date.now(),
            pid: process.pid,
            started_at: heartbeatStartedAt,
        }));
    } catch (_) {}
}

async function fetchTradesFromWallet(wallet: string): Promise<any[]> {
    try {
        const apiUrl = `https://data-api.polymarket.com/activity?user=${wallet}&limit=50&offset=0&sortBy=TIMESTAMP&sortDirection=DESC`;
        const response = await fetch(apiUrl, { method: "GET", headers: { Accept: "application/json" } });
        if (!response.ok) {
            logToFile(`API ERROR for wallet ${wallet}: ${response.status} ${response.statusText}`);
            return [];
        }
        const data = await response.json();
        if (!data || !Array.isArray(data)) {
            logToFile(`API: Invalid response for wallet ${wallet}`);
            return [];
        }
        const trades = data.filter(
            (item: any) =>
                item.type === "TRADE" && item.conditionId && item.asset && item.side && item.transactionHash
        );
        trades.forEach((t: any) => {
            t.sourceWallet = wallet;
        });
        return trades;
    } catch (error) {
        logToFile(`API ERROR for wallet ${wallet}: ${error instanceof Error ? error.message : String(error)}`);
        return [];
    }
}

async function fetchTradesFromAPI(): Promise<any[]> {
    const TARGET_WALLETS = reloadWalletsFromDashboard();
    if (!TARGET_WALLETS.length) return [];
    try {
        const results = await Promise.all(TARGET_WALLETS.map((w) => fetchTradesFromWallet(w)));
        const allTrades = results.flat();
        const unique = new Map<string, any>();
        for (const t of allTrades) {
            const key = `${t.transactionHash}-${t.conditionId}-${t.asset}`;
            if (!unique.has(key)) unique.set(key, t);
        }
        return Array.from(unique.values());
    } catch (error) {
        logToFile(`API ERROR: ${error instanceof Error ? error.message : String(error)}`);
        return [];
    }
}

let pollCount = 0;

function printStatus() {
    const { tradesDetected, tradesCopied, tradesSkipped, tradesFailed } = getStats();
    const time = new Date().toLocaleTimeString();
    const mode = env.DRY_RUN ? '[DRY]' : '[LIVE]';
    process.stdout.write(
        `\r${mode} ${time} | Polls: ${pollCount} | Detected: ${tradesDetected} | Copied: ${tradesCopied} | Skipped: ${tradesSkipped} | Failed: ${tradesFailed}   `
    );
}

async function pollAndProcessTrades() {
    pollCount++;
    try {
        const trades = await fetchTradesFromAPI();
        for (const item of trades) {
            try {
                const trade = convertToTradePayload(item);
                const side = (trade.side || "").toUpperCase();
                if (side !== "BUY" && side !== "SELL") continue;
                console.log(`[CopyTrade] Processing trade: conditionId=${trade.conditionId || 'MISSING'}, asset=${trade.asset}, side=${side}, market=${trade.title?.substring(0, 30)}`);
                await processTrade(trade);
                await new Promise((r) => setTimeout(r, 50));
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                logToFile(`TRADE PROCESSING ERROR: ${msg}`);
            }
        }
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        logToFile(`POLL ERROR: ${msg}`);
    }
    writeHeartbeat();
    printStatus();
}

async function main() {
    logger.info("🤖 POLYMARKET COPY TRADE (API)");
    reloadWalletsFromDashboard();
    const TARGET_WALLETS = getTargetWallets();

    if (!TARGET_WALLETS.length) {
        console.log("❌ Нет кошельков для копирования. Добавьте аккаунты в дашборде с полем «Target Wallets».");
        process.exit(1);
    }
    if (!env.PRIVATE_KEY) {
        console.log("❌ PRIVATE_KEY not set in .env");
        process.exit(1);
    }

    console.log(
        `Wallets: ${TARGET_WALLETS.length} (from dashboard accounts) | Order: ${env.ORDER_SIZE_IN_TOKENS ? "token amount" : `fixed ${POLYMARKET_COLLATERAL_SHORT} (strategy default)`}`
    );
    console.log(`Mode: ${env.DRY_RUN ? "DRY RUN (no orders)" : "LIVE (orders enabled)"} | Poll: ${POLL_INTERVAL_MS / 1000}s | Telegram: ${env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? "on" : "off"}`);
    if (env.DRY_RUN) console.log("⚠️  DRY_RUN=true: Set DRY_RUN=false in .env to place real orders.");
    console.log(`Log: ${LOG_FILE}\n`);

    loadProcessedTrades();

    const existingAccounts = getAllAccounts();
    console.log(`📊 Dashboard: ${existingAccounts.length} account(s), ${TARGET_WALLETS.length} target wallet(s) to poll`);
    for (const w of TARGET_WALLETS) {
        console.log(`   · ${w}`);
    }
    console.log(`💾 Dashboard DB: ${DB_PATH}`);

    // Dashboard "bot running" uses this file; write early so UI stays green during CLOB setup
    writeHeartbeat();

    if (!existsSync(LOG_FILE)) {
        writeFileSync(
            LOG_FILE,
            `================================================================================
Polymarket Copy Trade (API) - ${new Date().toISOString()}
Wallets: ${TARGET_WALLETS.length} | Poll: ${POLL_INTERVAL_MS / 1000}s
================================================================================\n\n`
        );
    }

    let client: ClobClient | null = null;
    try {
        client = await getClobClient();
        console.log("✅ CLOB connected");
        const eoa = getSignerEoaAddress();
        const envProxy = env.PROXY_WALLET_ADDRESS_OPTIONAL;
        if (eoa) console.log(`   EOA (PRIVATE_KEY): ${eoa}`);
        if (envProxy) {
            console.log(`   PROXY_WALLET_ADDRESS (.env): ${envProxy}`);
            try {
                const onChainProxy = await getPolymarketProxyWalletAddress(eoa!, env.CHAIN_ID as Chain);
                console.log(`   Proxy for this key (on-chain): ${onChainProxy}`);
                if (onChainProxy.toLowerCase() !== envProxy.toLowerCase()) {
                    console.log("❌ PROXY MISMATCH — .env proxy ≠ proxy for this PRIVATE_KEY. Balance on site will not match CLOB.");
                    console.log("   Fix PROXY_WALLET_ADDRESS in .env OR use the correct PRIVATE_KEY for polymarket.com/profile.");
                }
            } catch (_) {
                console.log("   (Could not verify on-chain proxy — run: npm run balance)");
            }
        }
        console.log(`   Wallet provider: ${walletProviderLabel()}`);
        console.log(`   SIGNATURE_TYPE=${env.SIGNATURE_TYPE} (${signatureTypeLabel()})`);
        await displayWalletBalance(client);
        if (env.ORDER_SIZE_IN_TOKENS) {
            await refreshCachedAvailableUsdc(client);
            setInterval(async () => {
                try {
                    if (client) await refreshCachedAvailableUsdc(client);
                } catch (_) {}
            }, 150 * 1000);
        }
    } catch (error) {
        console.log(`CLOB error (continuing): ${error instanceof Error ? error.message : String(error)}`);
    }

    if (env.DRY_RUN) {
        console.log(`✅ Paper mode: real wallet balance not required ($1000 virtual)`);
    } else if (client) {
        try {
            await client.updateBalanceAllowance({ asset_type: AssetType.COLLATERAL });
        } catch (_) {
            console.log("Balance sync (updateBalanceAllowance) failed – will retry on trade");
        }
        if (env.ORDER_SIZE_IN_TOKENS) {
            try {
                const balance = await getAvailableBalance(client, AssetType.COLLATERAL);
                if (balance <= 0) {
                    const eoa = getSignerEoaAddress();
                    const proxy = env.PROXY_WALLET_ADDRESS_OPTIONAL;
                    console.log(
                        `⚠️  ${POLYMARKET_COLLATERAL_SHORT} balance is zero — bot will keep polling but skip orders until funds are available`
                    );
                    if (eoa) console.log(`   EOA (PRIVATE_KEY): ${eoa}`);
                    if (proxy) console.log(`   Proxy (PROXY_WALLET_ADDRESS): ${proxy}`);
                    console.log(
                        "   CLOB reads balance on the proxy wallet from polymarket.com/profile — it must match the account where you deposited pUSD."
                    );
                } else {
                    console.log(`✅ Balance: $${balance.toFixed(2)} ${POLYMARKET_COLLATERAL_SHORT}`);
                }
            } catch (_) {
                console.log("Balance check failed – continuing; trades skipped until balance is readable");
            }
        }
    }

    if (!env.DRY_RUN) {
        try {
            await approveUSDCAllowance();
            if (client) await updateClobBalanceAllowance(client);
            console.log("✅ Allowances set\n");
        } catch (_) {
            console.log("Allowances failed – will retry on first trade\n");
        }
    } else {
        console.log("ℹ️  Allowance setup skipped (DRY_RUN mode)\n");
    }

    console.log(`🎯 Polling every ${POLL_INTERVAL_MS / 1000}s...\n`);
    console.log(`🛡️ Risk manager: SELL_PRICE=${env.SELL_PRICE} (sell when price < this until next 5m mark)\n`);

    writeHeartbeat();
    await pollAndProcessTrades();
    const pollInterval = setInterval(pollAndProcessTrades, POLL_INTERVAL_MS);
    const resolverInterval = startMarketResolver();
    /** Pending BUY: when price was below threshold, check until price > BUY_THRESHOLD then buy. Risk manager: sell if price < SELL_PRICE. */
    const RISK_CHECK_MS = 200;
    const riskInterval = setInterval(() => {
        void runPendingBuyCheck();
        void runRiskCheck();
    }, RISK_CHECK_MS);

    const shutdown = () => {
        clearInterval(pollInterval);
        clearInterval(resolverInterval);
        clearInterval(riskInterval);
        const { tradesDetected, tradesCopied, tradesSkipped, tradesFailed } = getStats();
        logToFile(`Bot stopped. Detected: ${tradesDetected}, Copied: ${tradesCopied}, Skipped: ${tradesSkipped}, Failed: ${tradesFailed}`);
        console.log("✅ Bot stopped");
    };
    process.on("SIGINT", () => {
        shutdown();
        process.exit(0);
    });
    process.on("SIGTERM", () => {
        shutdown();
        process.exit(0);
    });
}

main().catch((error) => {
        console.log("Fatal", error);
    process.exit(1);
});
