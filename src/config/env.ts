/**
 * Central environment configuration.
 * Load .env once and access all variables from here for easier management.
 *
 * Copy .env.example to .env and fill in your values.
 */

import { isAbsolute, resolve } from "path";
import { config as dotenvConfig } from "dotenv";

// Load .env from project root (stable even if process.cwd() is not the repo root)
export const projectRoot = resolve(__dirname, "..", "..");

function resolveProjectPath(value: string | undefined, fallback: string): string {
    const raw = value?.trim() || fallback;
    return isAbsolute(raw) ? raw : resolve(projectRoot, raw);
}

export const envFilePath = resolveProjectPath(process.env.ENV_FILE, ".env");
dotenvConfig({ path: envFilePath });

export type TickSize = "0.1" | "0.01" | "0.001" | "0.0001";
export type OrderTypeEnv = "FAK" | "FOK";
export type WalletProviderEnv = "phantom" | "metamask" | "other";

/** Polygon mainnet */
const CHAIN_ID_DEFAULT = 137;

/**
 * Polymarket CLOB collateral is Polymarket USD (pUSD), not legacy Polygon USDC.e.
 * Use in logs; env names like ORDER_SIZE_IN_USDC still mean “dollar-denominated collateral”.
 */
export const POLYMARKET_COLLATERAL_LABEL = "Polymarket USD (pUSD)";
export const POLYMARKET_COLLATERAL_SHORT = "pUSD";

function parseNum(value: string | undefined, defaultVal: number): number {
    if (value === undefined || value === "") return defaultVal;
    const n = parseInt(value, 10);
    return Number.isNaN(n) ? defaultVal : n;
}

function parseBool(value: string | undefined, defaultVal: boolean): boolean {
    if (value === undefined || value === "") return defaultVal;
    const v = value.trim().toLowerCase();
    if (v === "true" || v === "1" || v === "yes") return true;
    if (v === "false" || v === "0" || v === "no") return false;
    return defaultVal;
}

function parseWalletProvider(value: string | undefined): WalletProviderEnv {
    const v = value?.trim().toLowerCase();
    if (v === "metamask") return "metamask";
    if (v === "other") return "other";
    return "phantom";
}

/**
 * Central env object – single source of truth for all environment variables.
 */
export const env = {
    // --- Wallet & chain ---
    /** Private key of the trading wallet (required for trading/redemption). */
    get PRIVATE_KEY(): string | undefined {
        const v = process.env.PRIVATE_KEY?.trim();
        if (!v) return undefined;
        return v.startsWith("0x") ? v : `0x${v}`;
    },

    /** Chain ID (137 = Polygon mainnet, 80002 = Amoy testnet). */
    get CHAIN_ID(): number {
        return parseNum(process.env.CHAIN_ID, CHAIN_ID_DEFAULT);
    },

    /** Polymarket CLOB API base URL. */
    get CLOB_API_URL(): string {
        return process.env.CLOB_API_URL || "https://clob.polymarket.com";
    },

    /** Instance data directory: DB, heartbeat, and other mutable state. */
    get DATA_DIR(): string {
        return resolveProjectPath(process.env.DATA_DIR, "data");
    },

    /** Instance log directory: copytrade logs and processed-trade state. */
    get LOG_DIR(): string {
        return resolveProjectPath(process.env.LOG_DIR, "log");
    },

    /** Heartbeat file read by dashboard status. */
    get HEARTBEAT_PATH(): string {
        return resolveProjectPath(process.env.HEARTBEAT_PATH, "data/copytrade_heartbeat.json");
    },

    /** CLOB API credential file. Keep this separate per Polymarket account. */
    get CREDENTIAL_PATH(): string {
        return resolveProjectPath(process.env.CREDENTIAL_PATH, "src/data/credential.json");
    },

    /** Proxy (smart) wallet address used by Polymarket for this EOA. Must be set in .env. */
    get PROXY_WALLET_ADDRESS(): string {
        const v = this.PROXY_WALLET_ADDRESS_OPTIONAL;
        if (!v) throw new Error("PROXY_WALLET_ADDRESS is not set in .env — required for order placement. Find your proxy wallet at https://polymarket.com/profile");
        return v;
    },

    /** Proxy wallet if set; undefined otherwise (balance UI can still explain what's missing). */
    get PROXY_WALLET_ADDRESS_OPTIONAL(): string | undefined {
        const v = process.env.PROXY_WALLET_ADDRESS?.trim();
        return v || undefined;
    },

    /**
     * Polymarket CLOB signature type for this account:
     * 0 = EOA, 1 = email/Magic proxy, 2 = browser wallet/Gnosis Safe, 3 = EIP-1271 smart contract wallet (Phantom setup here).
     */
    get SIGNATURE_TYPE(): number {
        return parseNum(process.env.SIGNATURE_TYPE, 3);
    },

    /** Wallet/provider used to create the Polymarket account. Phantom is the default. */
    get WALLET_PROVIDER(): WalletProviderEnv {
        return parseWalletProvider(process.env.WALLET_PROVIDER);
    },

    /** True when bot will place real orders on Polymarket CLOB (not simulation). */
    get LIVE_TRADING(): boolean {
        return !this.DRY_RUN;
    },

    // --- RPC ---
    /** Override RPC URL. If set, RPC_TOKEN is ignored for the URL. */
    get RPC_URL(): string | undefined {
        return process.env.RPC_URL;
    },

    /** Alchemy (or similar) API token; used to build RPC URL if RPC_URL is not set. */
    get RPC_TOKEN(): string | undefined {
        return process.env.RPC_TOKEN;
    },

    // --- Trading (copy trade & order builder) ---
    /** Order type: FAK (fill-and-kill) or FOK (fill-or-kill). */
    get ORDER_TYPE(): OrderTypeEnv {
        const v = process.env.ORDER_TYPE?.toUpperCase();
        return v === "FOK" ? "FOK" : "FAK";
    },

    /** Price tick size: 0.1, 0.01, 0.001, or 0.0001. */
    get TICK_SIZE(): TickSize {
        const v = process.env.TICK_SIZE as TickSize | undefined;
        const allowed: TickSize[] = ["0.1", "0.01", "0.001", "0.0001"];
        return v && allowed.includes(v) ? v : "0.01";
    },

    /** Use negative-risk exchange. */
    get NEG_RISK(): boolean {
        return process.env.NEG_RISK === "true";
    },

    /**
     * If true, config.json amounts are token/share counts (pUSD notional ≈ amount × price).
     * If false, BUY uses available collateral wallet balance (\"all-in\"), ignoring config size.
     */
    get ORDER_SIZE_IN_TOKENS(): boolean {
        return process.env.ORDER_SIZE_IN_TOKENS !== "false";
    },

    /** If true, config.json amounts = fixed pUSD (Polymarket USD). No balance check, no price fetch. Fast path. */
    get ORDER_SIZE_IN_USDC(): boolean {
        return process.env.ORDER_SIZE_IN_USDC === "true";
    },

    /** Enable/disable copy trading (index.ts). */
    get ENABLE_COPY_TRADING(): boolean {
        return process.env.ENABLE_COPY_TRADING !== "false";
    },

    /** When true, no orders are placed (log only). Set to false to enable real buy/sell. */
    get DRY_RUN(): boolean {
        return process.env.DRY_RUN !== "false";
    },

    /** Auto-redemption interval in minutes (null = disabled). */
    get REDEEM_DURATION(): number | null {
        const v = process.env.REDEEM_DURATION || "120";
        if (v === undefined || v === "") return null;
        const n = parseInt(v, 10);
        return Number.isNaN(n) || n <= 0 ? null : n;
    },

    // --- API copy-trade (copytrade-api.ts) ---
    /** Poll interval in ms for fetching transactions. */
    get POLL_INTERVAL_MS(): number {
        return parseNum(process.env.POLL_INTERVAL_MS, 5000) || 5000;
    },

    /** Delay in ms between each wallet API request (rate limit). */
    get WALLET_FETCH_DELAY_MS(): number {
        return parseNum(process.env.WALLET_FETCH_DELAY_MS, 800) || 800;
    },

    /** BUY slippage in basis points (100 = 1%, 200 = 2%). We pay up to this much above trade price to improve fill. Default 200. */
    get BUY_SLIPPAGE_BPS(): number {
        const v = process.env.BUY_SLIPPAGE_BPS;
        if (v === undefined || v === "") return 200;
        const n = parseInt(v, 10);
        return Number.isNaN(n) || n < 0 ? 200 : Math.min(1000, n);
    },

    /** SELL slippage in basis points (100 = 1%). We accept this much below mid to improve fill. Default 100. */
    get SELL_SLIPPAGE_BPS(): number {
        const v = process.env.SELL_SLIPPAGE_BPS;
        if (v === undefined || v === "") return 100;
        const n = parseInt(v, 10);
        return Number.isNaN(n) || n < 0 ? 100 : Math.min(500, n);
    },

    /** Only copy BUY when target trade token price is strictly above this (e.g. 0.5). */
    get BUY_THRESHOLD(): number {
        const v = process.env.BUY_THRESHOLD;
        if (v === undefined || v === "") return 0.5;
        const n = parseFloat(v);
        return Number.isNaN(n) ? 0.5 : n;
    },

    /** Risk manager: sell token immediately when its price drops below this (e.g. 0.45). */
    get SELL_PRICE(): number {
        const v = process.env.SELL_PRICE;
        if (v === undefined || v === "") return 0.45;
        const n = parseFloat(v);
        return Number.isNaN(n) || n <= 0 ? 0.45 : n;
    },

    /** Sell immediately when token price reaches this (e.g. 0.98); do not hold for more. */
    get PROFIT_SELL_THRESHOLD(): number {
        const v = process.env.PROFIT_SELL_THRESHOLD;
        if (v === undefined || v === "") return 0.98;
        const n = parseFloat(v);
        return Number.isNaN(n) ? 0.98 : Math.max(0, Math.min(1, n));
    },

    /**
     * Independent stop-loss / take-profit monitor after each BUY.
     * Default false — copy bot exits when the target wallet SELLs (same as paper dashboard).
     */
    get RISK_MANAGER_ENABLED(): boolean {
        return parseBool(process.env.RISK_MANAGER_ENABLED, false);
    },

    /** Pending BUY: only buy when price > BUY_THRESHOLD and at least this many seconds have passed since the previous 5-minute boundary (default 210s). */
    get PENDING_BUY_TIME_THRESHOLD_SECONDS(): number {
        const v = process.env.PENDING_BUY_TIME_THRESHOLD_SECONDS;
        if (v === undefined || v === "") return 210;
        const n = parseInt(v, 10);
        return Number.isNaN(n) || n < 0 ? 210 : n;
    },

    /** Number of retries for order placement. */
    get ORDER_RETRY_ATTEMPTS(): number {
        return parseNum(process.env.ORDER_RETRY_ATTEMPTS, 5) || 5;
    },

    /** Delay in ms between order retry attempts. */
    get ORDER_RETRY_DELAY_MS(): number {
        return parseNum(process.env.ORDER_RETRY_DELAY_MS, 200) || 200;
    },

    // --- Real-time / WebSocket ---
    /** WebSocket URL for Polymarket real-time data (activity/trades). */
    get USER_REAL_TIME_DATA_URL(): string {
        return process.env.USER_REAL_TIME_DATA_URL || "wss://ws-live-data.polymarket.com";
    },

    // --- Telegram (optional, fire-and-forget) ---
    /** Telegram bot token for target trade notifications. If unset, notifications are skipped. */
    get TELEGRAM_BOT_TOKEN(): string | undefined {
        return process.env.TELEGRAM_BOT_TOKEN || undefined;
    },
    /** Telegram chat ID to send notifications to. */
    get TELEGRAM_CHAT_ID(): string | undefined {
        return process.env.TELEGRAM_CHAT_ID || undefined;
    },

    // --- Scripts / debug ---
    /** Enable debug logging. */
    get DEBUG(): boolean {
        return process.env.DEBUG === "true";
    },

    /** Condition ID for manual redeem script. */
    get CONDITION_ID(): string | undefined {
        return process.env.CONDITION_ID;
    },

    /** Index sets for manual redeem script (comma-separated). */
    get INDEX_SETS(): string | undefined {
        return process.env.INDEX_SETS;
    },
};

export function walletProviderLabel(provider: WalletProviderEnv = env.WALLET_PROVIDER): string {
    if (provider === "metamask") return "MetaMask";
    if (provider === "other") return "EVM wallet";
    return "Phantom Wallet";
}

export function signatureTypeLabel(signatureType = env.SIGNATURE_TYPE): string {
    switch (signatureType) {
        case 0:
            return "EOA";
        case 1:
            return "email/Magic proxy";
        case 2:
            return `${walletProviderLabel()} browser wallet / Gnosis Safe`;
        case 3:
            return "EIP-1271 smart contract wallet";
        default:
            return "unknown signature type";
    }
}

/**
 * Build RPC URL for a given chain ID.
 * Uses env.RPC_URL if set, otherwise builds from env.RPC_TOKEN or default endpoints.
 * If RPC_URL is a WebSocket URL (wss:// or ws://), converts to HTTPS so JsonRpcProvider can use it.
 */
export function getRpcUrl(chainId: number): string {
    if (env.RPC_URL) {
        const url = env.RPC_URL.trim();
        if (url.startsWith("wss://")) return url.replace(/^wss:\/\//, "https://");
        if (url.startsWith("ws://")) return url.replace(/^ws:\/\//, "http://");
        return url;
    }

    if (chainId === 137) {
        if (env.RPC_TOKEN) return `https://polygon-mainnet.g.alchemy.com/v2/${env.RPC_TOKEN}`;
        return "https://polygon-mainnet.g.alchemy.com/v2/Ag-cC4rPDzO7TbKw3Uaqj";
    }
    if (chainId === 80002) {
        if (env.RPC_TOKEN) return `https://polygon-amoy.g.alchemy.com/v2/${env.RPC_TOKEN}`;
        return "https://rpc-amoy.polygon.technology";
    }

    throw new Error(`Unsupported chain ID: ${chainId}. Supported: 137 (Polygon), 80002 (Amoy)`);
}
