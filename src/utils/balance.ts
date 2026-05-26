import { ClobClient, AssetType, type OpenOrder } from "@polymarket/clob-client-v2";
import { POLYMARKET_COLLATERAL_LABEL, POLYMARKET_COLLATERAL_SHORT } from "../config/env";

const CLOB_DECIMALS = 6;

/**
 * CLOB API commonly returns amounts in raw units (micro, 6 decimals).
 * If the string already contains a decimal point, treat it as human-readable.
 */
function parseClobAmount(value: string | number | undefined | null, decimals: number = CLOB_DECIMALS): number {
    if (value === undefined || value === null) return 0;

    if (typeof value === "number") {
        if (!Number.isFinite(value)) return 0;
        if (Math.abs(value) >= Math.pow(10, decimals - 1) && Number.isInteger(value)) {
            return value / Math.pow(10, decimals);
        }
        return value;
    }

    const trimmed = String(value).trim();
    if (!trimmed) return 0;

    const n = parseFloat(trimmed);
    if (Number.isNaN(n)) return 0;

    if (trimmed.includes(".")) return n;

    return n / Math.pow(10, decimals);
}

/**
 * Helper: normalize allowance from new API format
 */
function getAllowanceFromResponse(balanceResponse: any): number {
    if (!balanceResponse?.allowances) return 0;

    return Object.values(balanceResponse.allowances)
        .reduce((acc: number, val: any) => acc + Number(val), 0);
}

export interface CollateralBalanceDetails {
    total: number;
    available: number;
    allowance: number;
}

/** CLOB client may return an array or { data: [...] }. */
function normalizeOpenOrders(raw: unknown): OpenOrder[] {
    if (Array.isArray(raw)) return raw as OpenOrder[];
    if (raw && typeof raw === "object") {
        const o = raw as Record<string, unknown>;
        if (Array.isArray(o.data)) return o.data as OpenOrder[];
        if (Array.isArray(o.orders)) return o.orders as OpenOrder[];
    }
    return [];
}

/**
 * Read collateral (pUSD) balance from CLOB — total from API, available minus open BUY orders.
 */
export async function getCollateralBalanceDetails(client: ClobClient): Promise<CollateralBalanceDetails> {
    const balanceResponse = await client.getBalanceAllowance({
        asset_type: AssetType.COLLATERAL,
    });

    const total = parseClobAmount(balanceResponse.balance);
    const allowance = getAllowanceFromResponse(balanceResponse);

    let reservedAmount = 0;
    try {
        const openOrders = normalizeOpenOrders(await client.getOpenOrders());
        for (const order of openOrders) {
            if (order.side.toUpperCase() !== 'BUY') continue;
            const orderSize = parseClobAmount(order.original_size);
            const sizeMatched = parseClobAmount(order.size_matched);
            reservedAmount += Math.max(0, orderSize - sizeMatched);
        }
    } catch (e) {
        console.warn(
            `[Balance] getOpenOrders failed, using total as available: ${e instanceof Error ? e.message : String(e)}`
        );
    }

    const available = Math.max(0, total - reservedAmount);
    return { total, available, allowance };
}

/**
 * Calculate available balance for placing orders
 */
export async function getAvailableBalance(
    client: ClobClient,
    assetType: AssetType,
    tokenId?: string
): Promise<number> {
    try {
        if (assetType === AssetType.COLLATERAL && !tokenId) {
            const { available, total } = await getCollateralBalanceDetails(client);
            console.log(`Balance check: Total=${total}, Available=${available}`);
            return available;
        }

        const balanceResponse = await client.getBalanceAllowance({
            asset_type: assetType,
            ...(tokenId && { token_id: tokenId }),
        });

        const totalBalance = parseClobAmount(balanceResponse.balance);

        const openOrders = normalizeOpenOrders(
            await client.getOpenOrders(tokenId ? { asset_id: tokenId } : undefined)
        );

        let reservedAmount = 0;

        for (const order of openOrders) {
            const orderSide = order.side.toUpperCase();
            const isBuyOrder = orderSide === "BUY";
            const isSellOrder = orderSide === "SELL";

            if (
                (assetType === AssetType.COLLATERAL && isBuyOrder) ||
                (assetType === AssetType.CONDITIONAL && isSellOrder)
            ) {
                const orderSize = parseClobAmount(order.original_size);
                const sizeMatched = parseClobAmount(order.size_matched);
                reservedAmount += orderSize - sizeMatched;
            }
        }

        const availableBalance = totalBalance - reservedAmount;

        console.log(
            `Balance check: Total=${totalBalance}, Reserved=${reservedAmount}, Available=${availableBalance}`
        );

        return Math.max(0, availableBalance);
    } catch (error) {
        console.log(
            `Failed to get available balance: ${error instanceof Error ? error.message : String(error)}`
        );
        return 0;
    }
}

/**
 * Get and display wallet balance details
 */
export async function displayWalletBalance(client: ClobClient): Promise<void> {
    try {
        const balanceResponse = await client.getBalanceAllowance({
            asset_type: AssetType.COLLATERAL,
        });

        const balance = parseClobAmount(balanceResponse.balance);
        const allowance = getAllowanceFromResponse(balanceResponse);

        console.log("═══════════════════════════════════════");
        console.log(`💰 WALLET BALANCE & ALLOWANCE (${POLYMARKET_COLLATERAL_LABEL})`);
        console.log("═══════════════════════════════════════");
        console.log(`${POLYMARKET_COLLATERAL_SHORT} balance: ${balance.toFixed(6)}`);
        console.log(`${POLYMARKET_COLLATERAL_SHORT} allowance: ${allowance.toFixed(6)}`);
        console.log(
            `Available: ${balance.toFixed(6)} (Balance: ${balance.toFixed(6)}, Allowance: ${allowance.toFixed(6)})`
        );
        console.log("═══════════════════════════════════════");
    } catch (error) {
        console.log(
            `Failed to get wallet balance: ${error instanceof Error ? error.message : String(error)}`
        );
    }
}

/**
 * Validate BUY order balance
 */
export async function validateBuyOrderBalance(
    client: ClobClient,
    requiredAmount: number
): Promise<{
    valid: boolean;
    available: number;
    required: number;
    balance?: number;
    allowance?: number;
}> {
    try {
        const balanceResponse = await client.getBalanceAllowance({
            asset_type: AssetType.COLLATERAL,
        });

        const balance = parseClobAmount(balanceResponse.balance);
        const allowance = getAllowanceFromResponse(balanceResponse);

        const available = await getAvailableBalance(client, AssetType.COLLATERAL);
        const valid = available >= requiredAmount;

        if (!valid) {
            console.log("═══════════════════════════════════════");
            console.log("⚠️  INSUFFICIENT BALANCE/ALLOWANCE");
            console.log("═══════════════════════════════════════");
            console.log(`Required: ${requiredAmount.toFixed(6)} ${POLYMARKET_COLLATERAL_SHORT}`);
            console.log(`Available: ${available.toFixed(6)} ${POLYMARKET_COLLATERAL_SHORT}`);
            console.log(`Balance: ${balance.toFixed(6)} ${POLYMARKET_COLLATERAL_SHORT}`);
            console.log(`Allowance: ${allowance.toFixed(6)} ${POLYMARKET_COLLATERAL_SHORT}`);
            console.log("═══════════════════════════════════════");
        }

        return { valid, available, required: requiredAmount, balance, allowance };
    } catch (error) {
        console.log(
            `Failed to validate balance: ${error instanceof Error ? error.message : String(error)}`
        );

        const available = await getAvailableBalance(client, AssetType.COLLATERAL);
        return { valid: false, available, required: requiredAmount };
    }
}

/**
 * Validate SELL order balance
 */
export async function validateSellOrderBalance(
    client: ClobClient,
    tokenId: string,
    requiredAmount: number
): Promise<{ valid: boolean; available: number; required: number }> {
    const available = await getAvailableBalance(client, AssetType.CONDITIONAL, tokenId);
    const valid = available >= requiredAmount;

    if (!valid) {
        console.log(
            `Insufficient token balance: Token=${tokenId.substring(0, 20)}..., Required=${requiredAmount}, Available=${available}`
        );
    }

    return { valid, available, required: requiredAmount };
}