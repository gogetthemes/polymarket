#!/usr/bin/env ts-node
/** Quick smoke test: account + mirror INSERT + count. Run: npx ts-node src/dev/verify-dashboard-write.ts */
import { v4 as uuidv4 } from 'uuid';
import db, { DB_PATH } from '../db/database';
import { ensureDashboardAccounts, resolveAccountsForCopiedTrade } from '../services/wallet-service';
import { mirrorCopiedTrade } from '../services/dashboard-mirror';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

const configPath = resolve(__dirname, '../config/config.json');
const config = existsSync(configPath)
    ? (JSON.parse(readFileSync(configPath, 'utf-8')) as Record<string, unknown>)
    : {};
const wallets = Object.keys(config).filter((k) => typeof config[k] === 'number');
if (!wallets.length) {
    console.error('FAIL: no wallets in src/config/config.json');
    process.exit(1);
}

const wallet = wallets[0]!;
ensureDashboardAccounts(wallets, { mode: 'paper', initial_balance: 1000 });
const accounts = resolveAccountsForCopiedTrade(wallet);
if (!accounts.length) {
    console.error('FAIL: no account resolved for', wallet);
    process.exit(1);
}

const account = accounts[0]!;
const txHash = `test-${uuidv4()}`;
const ok = mirrorCopiedTrade(account.id, account.mode, {
    sourceWallet: wallet,
    asset: 'test-asset-' + Date.now(),
    conditionId: 'test-condition',
    market: 'Verify dashboard write',
    outcome: 'Yes',
    side: 'BUY',
    price: 0.5,
    size: 10,
    txHash,
}, 'Verify dashboard write');

const count = (db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number }).c;
const row = db.prepare('SELECT id, market, tx_hash FROM trades WHERE tx_hash = ?').get(txHash) as
    | { id: string; market: string; tx_hash: string }
    | undefined;

db.prepare('DELETE FROM trades WHERE tx_hash = ?').run(txHash);

console.log('DB_PATH:', DB_PATH);
console.log('mirrorCopiedTrade:', ok ? 'OK' : 'FAIL');
console.log('row found:', row ? row.market : 'none');
console.log('trade_count (before cleanup):', count);
process.exit(ok && row ? 0 : 1);
