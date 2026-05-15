import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { createDefaultStrategy } from '../core/strategy-engine';
import type { Account, AccountMode } from '../db/types';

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
}): Account {
    const id = uuidv4();
    const strategyId = uuidv4();
    const now = new Date().toISOString();
    const initialBalance = params.initial_balance ?? 1000;

    db.prepare(`
        INSERT INTO accounts (id, name, wallet_address, source_wallets, mode, initial_balance, current_balance, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
        id,
        params.name,
        params.wallet_address ?? '',
        JSON.stringify(params.source_wallets ?? []),
        params.mode ?? 'paper',
        initialBalance,
        initialBalance,
        now
    );

    createDefaultStrategy(id, strategyId);

    return getAccountById(id)!;
}

export function updateAccount(id: string, updates: Partial<{
    name: string;
    wallet_address: string;
    source_wallets: string[];
    mode: AccountMode;
    is_active: boolean;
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

export function getAccountsForSourceWallet(walletAddress: string): Account[] {
    const needle = walletAddress.toLowerCase();
    const all = getAllAccounts();
    return all.filter(acc =>
        acc.is_active &&
        acc.source_wallets.map(w => w.toLowerCase()).includes(needle)
    );
}

/**
 * Create dashboard accounts for each target wallet from config.json if missing.
 * Trades are only written to SQLite when an active account watches that source_wallet.
 */
export function ensureDashboardAccounts(
    targetWallets: string[],
    options: { mode?: AccountMode; initial_balance?: number } = {}
): number {
    const existing = getAllAccounts();
    const tracked = new Set(
        existing.flatMap(a => a.source_wallets.map(w => w.toLowerCase()))
    );
    let seeded = 0;
    const mode = options.mode ?? 'paper';
    const initialBalance = options.initial_balance ?? (mode === 'paper' ? 1000 : 0);

    for (const wallet of targetWallets) {
        const key = wallet.toLowerCase();
        if (tracked.has(key)) continue;
        const shortAddr = `${wallet.substring(0, 6)}...${wallet.substring(wallet.length - 4)}`;
        createAccount({
            name: `Copy ${shortAddr}`,
            source_wallets: [wallet],
            mode,
            initial_balance: initialBalance,
        });
        tracked.add(key);
        seeded++;
    }
    return seeded;
}

export function updateBalance(accountId: string, newBalance: number): void {
    db.prepare('UPDATE accounts SET current_balance = ? WHERE id = ?').run(newBalance, accountId);
}
