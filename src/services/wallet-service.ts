import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { createDefaultStrategy, getStrategyForAccount } from '../core/strategy-engine';
import type { Account, AccountMode } from '../db/types';

function getProxyWalletAddressSafe(): string {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { env } = require('../config/env') as { env: { PROXY_WALLET_ADDRESS: string } };
        return env.PROXY_WALLET_ADDRESS;
    } catch {
        return '';
    }
}

type AccountRow = Omit<Account, 'source_wallets' | 'is_active'> & {
    source_wallets: string;
    is_active: number;
};

function parseAccount(row: AccountRow): Account {
    return {
        ...row,
        source_wallets: JSON.parse(row.source_wallets || '[]'),
        is_active: row.is_active === 1,
    };
}

export function getAllAccounts(): Account[] {
    const rows = db.prepare('SELECT * FROM accounts ORDER BY created_at DESC').all() as AccountRow[];
    return rows.map(parseAccount);
}

export function getAccountById(id: string): Account | null {
    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as AccountRow | undefined;
    return row ? parseAccount(row) : null;
}

export function createAccount(params: {
    name: string;
    wallet_address?: string;
    source_wallets?: string[];
    mode?: AccountMode;
    initial_balance?: number;
    strategy_name?: string;
}): Account {
    const id = uuidv4();
    const strategyId = uuidv4();
    const now = new Date().toISOString();
    const initialBalance = params.initial_balance ?? 1000;

    let walletAddress = params.wallet_address ?? '';
    if (!walletAddress && (params.mode ?? 'paper') === 'real') {
        walletAddress = getProxyWalletAddressSafe();
    }

    db.prepare(`
        INSERT INTO accounts (id, name, wallet_address, source_wallets, mode, initial_balance, current_balance, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
        id,
        params.name,
        walletAddress,
        JSON.stringify(params.source_wallets ?? []),
        params.mode ?? 'paper',
        initialBalance,
        initialBalance,
        now
    );

    createDefaultStrategy(id, strategyId, params.strategy_name ?? 'Default Strategy');

    return getAccountById(id)!;
}

export function updateAccount(id: string, updates: Partial<{
    name: string;
    wallet_address: string;
    source_wallets: string[];
    mode: AccountMode;
    is_active: boolean;
    strategy_template_id: string | null;
    initial_balance: number;
    current_balance: number;
}>): Account | null {
    const account = getAccountById(id);
    if (!account) return null;

    const fields: string[] = [];
    const values: unknown[] = [];

    if (updates.name !== undefined) { fields.push('name = ?'); values.push(updates.name); }
    if (updates.wallet_address !== undefined) { fields.push('wallet_address = ?'); values.push(updates.wallet_address); }
    if (updates.source_wallets !== undefined) { fields.push('source_wallets = ?'); values.push(JSON.stringify(updates.source_wallets)); }
    if (updates.mode !== undefined) { fields.push('mode = ?'); values.push(updates.mode); }
    if (updates.is_active !== undefined) { fields.push('is_active = ?'); values.push(updates.is_active ? 1 : 0); }
    if (updates.strategy_template_id !== undefined) {
        fields.push('strategy_template_id = ?');
        values.push(updates.strategy_template_id);
    }
    if (updates.initial_balance !== undefined) {
        fields.push('initial_balance = ?');
        values.push(updates.initial_balance);
    }
    if (updates.current_balance !== undefined) {
        fields.push('current_balance = ?');
        values.push(updates.current_balance);
    }

    if (fields.length === 0) return account;

    values.push(id);
    db.prepare(`UPDATE accounts SET ${fields.join(', ')} WHERE id = ?`).run(...values);

    return getAccountById(id);
}

export function deleteAccount(id: string): boolean {
    const result = db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
    return result.changes > 0;
}

export function pauseAccount(id: string): Account | null {
    return updateAccount(id, { is_active: false });
}

export function resumeAccount(id: string): Account | null {
    return updateAccount(id, { is_active: true });
}

export function getAccountsForSourceWallet(walletAddress: string, mode?: AccountMode): Account[] {
    const needle = walletAddress.toLowerCase();
    const all = getAllAccounts();
    return all.filter(acc =>
        acc.is_active &&
        (!mode || acc.mode === mode) &&
        acc.source_wallets.map(w => w.toLowerCase()).includes(needle)
    );
}

export function getRealAccountsForSourceWallet(walletAddress: string): Account[] {
    return getAccountsForSourceWallet(walletAddress, 'real');
}

function byNewestAccount(a: Account, b: Account): number {
    return Date.parse(b.created_at || '') - Date.parse(a.created_at || '');
}

export function getPrimaryRealAccountForSourceWallet(sourceWallet: string): Account | null {
    const realAccounts = getRealAccountsForSourceWallet(sourceWallet);
    if (realAccounts.length === 0) return null;
    const templated = realAccounts.filter(a => !!a.strategy_template_id);
    const candidates = (templated.length > 0 ? templated : realAccounts).sort(byNewestAccount);
    const primary = candidates[0] ?? null;
    if (primary && realAccounts.length > 1) {
        console.warn(
            `[Wallets] ${realAccounts.length} active real accounts watch ${sourceWallet}. ` +
            `Using one primary real account to avoid duplicate live orders: ${primary.name} (${primary.id}).`
        );
    }
    return primary;
}

/** Unique target wallets from active dashboard accounts (source of truth for copytrade). */
export function getDistinctSourceWallets(activeOnly = true): string[] {
    const accounts = getAllAccounts().filter(a => !activeOnly || a.is_active);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const acc of accounts) {
        for (const w of acc.source_wallets) {
            const trimmed = w?.trim();
            if (!trimmed) continue;
            const key = trimmed.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(trimmed);
        }
    }
    return out;
}

export function isSourceWalletWatched(sourceWallet: string): boolean {
    return getAccountsForSourceWallet(sourceWallet).length > 0;
}

export function isSourceWalletWatchedForReal(sourceWallet: string): boolean {
    return getRealAccountsForSourceWallet(sourceWallet).length > 0;
}

/** Legacy live CLOB size hint from first active real account watching this target wallet. */
export function getLiveOrderSizeForSourceWallet(sourceWallet: string): number {
    const account = getPrimaryRealAccountForSourceWallet(sourceWallet);
    if (!account) return 0;
    const strategy = getStrategyForAccount(account.id);
    const size = strategy?.default_size ?? 1;
    return size > 0 ? size : 1;
}

export function buildWalletOrderSizeMap(): Record<string, number> {
    const map: Record<string, number> = {};
    for (const w of getDistinctSourceWallets()) {
        const size = getLiveOrderSizeForSourceWallet(w);
        map[w.toLowerCase()] = size;
    }
    return map;
}

/** Accounts that should receive a copy of trades from this target wallet. */
export function resolveAccountsForCopiedTrade(sourceWallet: string): Account[] {
    const accounts = getAccountsForSourceWallet(sourceWallet);
    const paper = accounts.filter(a => a.mode === 'paper');
    const real = getPrimaryRealAccountForSourceWallet(sourceWallet);
    return real ? [...paper, real] : paper;
}

/** @deprecated Wallets come from dashboard accounts only. Kept for API compatibility. */
export function ensureDashboardAccounts(
    _targetWallets: string[],
    _options: { mode?: AccountMode; initial_balance?: number } = {}
): number {
    return 0;
}

export function updateBalance(accountId: string, newBalance: number): void {
    db.prepare('UPDATE accounts SET current_balance = ? WHERE id = ?').run(newBalance, accountId);
}
