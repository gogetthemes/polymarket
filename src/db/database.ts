import Database from 'better-sqlite3';
import { resolve } from 'path';
import { mkdirSync, existsSync } from 'fs';

/** Fixed path relative to project root (not cwd) — bot and dashboard share one DB */
const PROJECT_ROOT = resolve(__dirname, '../..');
const DATA_DIR = resolve(PROJECT_ROOT, 'data');
export const DB_PATH = resolve(DATA_DIR, 'polymarket_v2.db');

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        wallet_address TEXT NOT NULL DEFAULT '',
        source_wallets TEXT NOT NULL DEFAULT '[]',
        mode TEXT NOT NULL DEFAULT 'paper',
        initial_balance REAL NOT NULL DEFAULT 1000,
        current_balance REAL NOT NULL DEFAULT 1000,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS strategies (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT 'Default',
        enabled INTEGER NOT NULL DEFAULT 1,
        default_size REAL NOT NULL DEFAULT 1,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS strategy_rules (
        id TEXT PRIMARY KEY,
        strategy_id TEXT NOT NULL,
        min_trade_size REAL NOT NULL DEFAULT 0,
        max_trade_size REAL NOT NULL DEFAULT 9999,
        order_size_usd REAL NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (strategy_id) REFERENCES strategies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS trades (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        source_wallet TEXT NOT NULL DEFAULT '',
        asset TEXT NOT NULL DEFAULT '',
        condition_id TEXT,
        market TEXT NOT NULL DEFAULT '',
        outcome TEXT NOT NULL DEFAULT '',
        side TEXT NOT NULL DEFAULT 'BUY',
        price REAL NOT NULL DEFAULT 0,
        size REAL NOT NULL DEFAULT 0,
        notional_value REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'RECEIVED',
        entry_time TEXT NOT NULL,
        exit_time TEXT,
        tx_hash TEXT,
        mode TEXT NOT NULL DEFAULT 'paper',
        exit_price REAL,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    -- Add condition_id column if upgrading from older schema

    CREATE TABLE IF NOT EXISTS pending_trades (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        source_wallet TEXT NOT NULL DEFAULT '',
        asset TEXT NOT NULL DEFAULT '',
        condition_id TEXT,
        market TEXT NOT NULL DEFAULT '',
        outcome TEXT NOT NULL DEFAULT '',
        side TEXT NOT NULL DEFAULT 'BUY',
        price REAL NOT NULL DEFAULT 0,
        size REAL NOT NULL DEFAULT 0,
        notional_value REAL NOT NULL DEFAULT 0,
        tx_hash TEXT,
        mode TEXT NOT NULL DEFAULT 'paper',
        created_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_pending_account ON pending_trades(account_id);

    CREATE TABLE IF NOT EXISTS pnl_history (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        trade_id TEXT NOT NULL,
        realized_pnl REAL NOT NULL DEFAULT 0,
        unrealized_pnl REAL NOT NULL DEFAULT 0,
        timestamp TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
        FOREIGN KEY (trade_id) REFERENCES trades(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_trades_account ON trades(account_id);
    CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
    CREATE INDEX IF NOT EXISTS idx_trades_entry_time ON trades(entry_time);
    CREATE INDEX IF NOT EXISTS idx_trades_source_wallet ON trades(source_wallet);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_trades_account_txhash ON trades(account_id, tx_hash) WHERE tx_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_pnl_account ON pnl_history(account_id);
    CREATE INDEX IF NOT EXISTS idx_pnl_timestamp ON pnl_history(timestamp);
    CREATE INDEX IF NOT EXISTS idx_strategies_account ON strategies(account_id);
`);

export default db;
