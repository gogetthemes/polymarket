import { Wallet } from '@ethersproject/wallet';
import { readFileSync } from 'fs';
import { AssetType } from '@polymarket/clob-client-v2';
import { env, signatureTypeLabel } from '../config/env';
import { getClobClient } from '../providers/clobclient';
import { getCredentialPath } from '../security/createCredential';
import { getCollateralBalanceDetails } from '../utils/balance';
import { getAllAccounts, updateAccount, updateBalance } from './wallet-service';

export interface PolymarketBalanceSnapshot {
    proxy_address: string;
    /** Portfolio value shown by the dashboard: cash pUSD + current open positions value. */
    total: number;
    /** Available cash pUSD on CLOB, excluding reserved BUY orders. */
    available: number;
    allowance: number;
    cash_total: number;
    cash_available: number;
    positions_value: number;
    portfolio_value: number;
}

const DATA_API = 'https://data-api.polymarket.com';

export function getSignerEoaAddress(): string | null {
    if (!env.PRIVATE_KEY) return null;
    try {
        return new Wallet(env.PRIVATE_KEY).address;
    } catch {
        return null;
    }
}

function parseNumber(value: unknown): number {
    const n = typeof value === 'number' ? value : parseFloat(String(value ?? '0'));
    return Number.isFinite(n) ? n : 0;
}

export async function fetchPolymarketPositionsValue(user: string): Promise<number> {
    try {
        const url = `${DATA_API}/value?user=${encodeURIComponent(user)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        const data = await res.json() as unknown;
        const rows = Array.isArray(data) ? data : [data];
        const row = rows.find((r) => {
            if (!r || typeof r !== 'object') return false;
            const u = (r as { user?: unknown }).user;
            return !u || String(u).toLowerCase() === user.toLowerCase();
        });
        if (!row || typeof row !== 'object') return 0;
        return parseNumber((row as { value?: unknown }).value);
    } catch (e) {
        console.warn(`[Balance] data-api positions value failed: ${e instanceof Error ? e.message : String(e)}`);
        return 0;
    }
}

export async function fetchPolymarketBalance(): Promise<PolymarketBalanceSnapshot> {
    if (!env.PRIVATE_KEY) {
        throw new Error('PRIVATE_KEY не задан в .env');
    }
    const proxyAddress = env.PROXY_WALLET_ADDRESS_OPTIONAL;
    if (!proxyAddress) {
        const eoa = getSignerEoaAddress();
        throw new Error(
            'PROXY_WALLET_ADDRESS не задан в .env. Откройте polymarket.com/profile и скопируйте proxy-кошелёк' +
            (eoa ? ` (EOA из PRIVATE_KEY: ${eoa})` : '')
        );
    }

    let client;
    try {
        client = await getClobClient();
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`CLOB клиент: ${msg}. Проверьте PRIVATE_KEY, PROXY_WALLET_ADDRESS и файл credentials.`);
    }

    try {
        await client.updateBalanceAllowance({ asset_type: AssetType.COLLATERAL });
    } catch (e) {
        console.warn(
            `[Balance] updateBalanceAllowance: ${e instanceof Error ? e.message : String(e)}`
        );
    }

    const details = await getCollateralBalanceDetails(client);
    if (details.total <= 0 && details.allowance <= 0) {
        console.warn(
            `[Balance] CLOB вернул 0 — проверьте PROXY_WALLET_ADDRESS=${proxyAddress.substring(0, 12)}… ` +
            'и что pUSD лежит на proxy, не только на EOA'
        );
    }

    const positionsValue = await fetchPolymarketPositionsValue(proxyAddress);
    const portfolioValue = details.total + positionsValue;

    return {
        proxy_address: proxyAddress,
        total: portfolioValue,
        available: details.available,
        allowance: details.allowance,
        cash_total: details.total,
        cash_available: details.available,
        positions_value: positionsValue,
        portfolio_value: portfolioValue,
    };
}

/**
 * Pull pUSD from Polymarket CLOB into dashboard accounts (mode=real).
 * If no real accounts exist, still returns live balance for UI.
 */
export interface BalanceDiagnosticStep {
    step: string;
    ok: boolean;
    detail: string;
}

/** Step-by-step checks for UI / support when balance shows $0 or errors. */
export async function diagnosePolymarketBalance(): Promise<{
    ok: boolean;
    steps: BalanceDiagnosticStep[];
    balance?: PolymarketBalanceSnapshot;
}> {
    const steps: BalanceDiagnosticStep[] = [];

    if (!env.PRIVATE_KEY) {
        steps.push({
            step: 'PRIVATE_KEY',
            ok: false,
            detail: 'Не задан в .env в корне проекта',
        });
        return { ok: false, steps };
    }
    steps.push({ step: 'PRIVATE_KEY', ok: true, detail: 'Задан' });

    const eoa = getSignerEoaAddress();
    steps.push({
        step: 'EOA',
        ok: !!eoa,
        detail: eoa ?? 'Невалидный PRIVATE_KEY',
    });

    const proxy = env.PROXY_WALLET_ADDRESS_OPTIONAL;
    if (!proxy) {
        steps.push({
            step: 'PROXY_WALLET_ADDRESS',
            ok: false,
            detail:
                'Не задан. Откройте https://polymarket.com/profile и скопируйте proxy-кошелёк' +
                (eoa ? ` (EOA: ${eoa})` : ''),
        });
        return { ok: false, steps };
    }
    steps.push({ step: 'PROXY_WALLET_ADDRESS', ok: true, detail: proxy });

    try {
        const client = await getClobClient();
        steps.push({ step: 'CLOB_CLIENT', ok: true, detail: 'Клиент и credentials OK' });

        try {
            await client.updateBalanceAllowance({ asset_type: AssetType.COLLATERAL });
            steps.push({ step: 'ALLOWANCE_SYNC', ok: true, detail: 'updateBalanceAllowance выполнен' });
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            steps.push({ step: 'ALLOWANCE_SYNC', ok: false, detail: msg });
        }

        // Debug: log raw CLOB response to diagnose zero-balance issue
        const { AssetType: AT, ClobClient: ClobClientClass, Chain: ChainEnum } = await import('@polymarket/clob-client-v2');
        const rawBalanceResponse = await client.getBalanceAllowance({ asset_type: AT.COLLATERAL });
        console.log('[Diagnostic] Raw CLOB getBalanceAllowance response:', JSON.stringify(rawBalanceResponse));
        console.log('[Diagnostic] Current SIGNATURE_TYPE:', `${env.SIGNATURE_TYPE} (${signatureTypeLabel()})`);

        const details = await getCollateralBalanceDetails(client);
        const display = details.available > 0 ? details.available : details.total;

        // If balance is 0, try all SIGNATURE_TYPE values to find the correct one
        let signatureHint = '';
        if (display <= 0) {
            const wallet = new Wallet(env.PRIVATE_KEY!);
            const creds = JSON.parse(readFileSync(getCredentialPath(), 'utf-8'));
            const secretBase64 = creds.secret.replace(/-/g, '+').replace(/_/g, '/');

            for (const sigType of [0, 1, 2, 3]) {
                if (sigType === env.SIGNATURE_TYPE) continue;
                try {
                    const testClient = new ClobClientClass({
                        host: env.CLOB_API_URL,
                        chain: env.CHAIN_ID as any,
                        signer: wallet,
                        creds: { key: creds.key, secret: secretBase64, passphrase: creds.passphrase },
                        signatureType: sigType,
                        funderAddress: proxy,
                    });
                    await testClient.updateBalanceAllowance({ asset_type: AT.COLLATERAL });
                    const testResp = await testClient.getBalanceAllowance({ asset_type: AT.COLLATERAL });
                    const testBalance = parseFloat(String(testResp.balance || '0'));
                    console.log(`[Diagnostic] SIGNATURE_TYPE=${sigType} (${signatureTypeLabel(sigType)}) -> balance=${testBalance}`);
                    if (testBalance > 0) {
                        signatureHint = ` SIGNATURE_TYPE=${sigType} (${signatureTypeLabel(sigType)}) returned balance ${testBalance}. Set SIGNATURE_TYPE=${sigType} in .env`;
                        break;
                    }
                } catch (e) {
                    console.log(`[Diagnostic] SIGNATURE_TYPE=${sigType} (${signatureTypeLabel(sigType)}) -> error: ${e instanceof Error ? e.message : String(e)}`);
                }
            }
        }

        steps.push({
            step: 'CLOB_BALANCE',
            ok: display > 0,
            detail:
                display > 0
                    ? `total=$${details.total.toFixed(2)} available=$${details.available.toFixed(2)} pUSD`
                    : `CLOB returned 0 (SIGNATURE_TYPE=${env.SIGNATURE_TYPE}, ${signatureTypeLabel()}). Raw: ${JSON.stringify(rawBalanceResponse)}.${signatureHint || ' Try SIGNATURE_TYPE=0, 1, 2, or 3 in .env'}`,
        });

        const positionsValue = await fetchPolymarketPositionsValue(proxy);
        const portfolioValue = details.total + positionsValue;
        const balance: PolymarketBalanceSnapshot = {
            proxy_address: proxy,
            total: portfolioValue,
            available: details.available,
            allowance: details.allowance,
            cash_total: details.total,
            cash_available: details.available,
            positions_value: positionsValue,
            portfolio_value: portfolioValue,
        };
        return { ok: display > 0, steps, balance };
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        steps.push({ step: 'CLOB_CLIENT', ok: false, detail: msg });
        return { ok: false, steps };
    }
}

export async function syncPolymarketBalanceToAccounts(): Promise<{
    success: boolean;
    balance: PolymarketBalanceSnapshot;
    accounts_updated: number;
    warning?: string;
}> {
    const balance = await fetchPolymarketBalance();
    const displayBalance = balance.portfolio_value;

    const realAccounts = getAllAccounts().filter(a => a.mode === 'real');
    let accountsUpdated = 0;

    for (const acc of realAccounts) {
        updateBalance(acc.id, displayBalance);
        if (!acc.wallet_address) {
            updateAccount(acc.id, { wallet_address: balance.proxy_address });
        }
        accountsUpdated++;
    }

    let warning: string | undefined;
    if (accountsUpdated === 0) {
        warning =
            `Баланс Polymarket portfolio: $${displayBalance.toFixed(2)}. ` +
            'В дашборде нет real-аккаунтов — сумма на карточке всё равно с кошелька.';
    } else if (balance.cash_available <= 0 && balance.cash_total > 0) {
        warning = `CLOB cash=$${balance.cash_total.toFixed(2)}, available=$${balance.cash_available.toFixed(2)} — проверьте allowance.`;
    }

    console.log(
        `[Balance] Synced portfolio $${displayBalance.toFixed(2)} (cash $${balance.cash_total.toFixed(2)} + positions $${balance.positions_value.toFixed(2)}) → ${accountsUpdated} real account(s) | proxy ${balance.proxy_address.substring(0, 10)}...`
    );

    return {
        success: true,
        balance,
        accounts_updated: accountsUpdated,
        warning,
    };
}
