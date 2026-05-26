import Database from 'better-sqlite3';
import { resolve } from 'path';
import { mkdirSync, existsSync } from 'fs';
import { env } from '../config/env';

/** Fixed path relative to project root (not cwd) — bot and dashboard share one DB */
const DATA_DIR = env.DATA_DIR;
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
        market_slug TEXT,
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
        end_date TEXT,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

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
    CREATE INDEX IF NOT EXISTS idx_trades_account_condition_entry ON trades(account_id, condition_id, entry_time);

    CREATE INDEX IF NOT EXISTS idx_pnl_account ON pnl_history(account_id);
    CREATE INDEX IF NOT EXISTS idx_pnl_timestamp ON pnl_history(timestamp);
    CREATE INDEX IF NOT EXISTS idx_strategies_account ON strategies(account_id);

    CREATE TABLE IF NOT EXISTS strategy_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        default_size REAL NOT NULL DEFAULT 1,
        min_coefficient REAL NOT NULL DEFAULT 0,
        max_coefficient REAL NOT NULL DEFAULT 999,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS strategy_template_rules (
        id TEXT PRIMARY KEY,
        template_id TEXT NOT NULL,
        min_trade_size REAL NOT NULL DEFAULT 0,
        max_trade_size REAL NOT NULL DEFAULT 9999,
        min_coefficient REAL NOT NULL DEFAULT 0,
        max_coefficient REAL NOT NULL DEFAULT 999,
        order_size_usd REAL NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (template_id) REFERENCES strategy_templates(id) ON DELETE CASCADE
    );
`);

function migrateColumn(table: string, column: string, ddl: string): void {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some(c => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    }
}

migrateColumn('trades', 'entry_coefficient', 'REAL');
migrateColumn('strategies', 'min_coefficient', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategies', 'max_coefficient', 'REAL NOT NULL DEFAULT 999');
migrateColumn('strategy_rules', 'min_coefficient', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategy_rules', 'max_coefficient', 'REAL NOT NULL DEFAULT 999');
migrateColumn('strategy_rules', 'min_entry_price', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategy_rules', 'max_entry_price', 'REAL NOT NULL DEFAULT 1');
migrateColumn('strategies', 'min_entry_price', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategies', 'max_entry_price', 'REAL NOT NULL DEFAULT 1');
migrateColumn('strategies', 'min_target_notional', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategies', 'max_target_notional', 'REAL NOT NULL DEFAULT 999999');
migrateColumn('strategy_templates', 'min_entry_price', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategy_templates', 'max_entry_price', 'REAL NOT NULL DEFAULT 1');
migrateColumn('strategy_templates', 'min_target_notional', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategy_templates', 'max_target_notional', 'REAL NOT NULL DEFAULT 999999');
migrateColumn('strategy_template_rules', 'min_entry_price', 'REAL NOT NULL DEFAULT 0');
migrateColumn('strategy_template_rules', 'max_entry_price', 'REAL NOT NULL DEFAULT 1');
migrateColumn('trades', 'match_phase', "TEXT DEFAULT 'unknown'");
migrateColumn('trades', 'total_side', 'TEXT');
migrateColumn('trades', 'total_line', 'REAL');
migrateColumn('trades', 'bet_type', 'TEXT');
migrateColumn('trades', 'sports_market_type', 'TEXT');
migrateColumn('trades', 'sport_label', 'TEXT');
migrateColumn('trades', 'market_category', 'TEXT');
migrateColumn('trades', 'market_tags', 'TEXT');
migrateColumn('trades', 'signal_lag_ms', 'INTEGER');
migrateColumn('strategies', 'max_signal_age_ms', 'INTEGER NOT NULL DEFAULT 30000');
migrateColumn('strategies', 'market_cooldown_ms', 'INTEGER NOT NULL DEFAULT 900000');
migrateColumn('strategies', 'match_phase_filter', "TEXT NOT NULL DEFAULT 'all'");
migrateColumn('strategies', 'strict_order_size', 'INTEGER NOT NULL DEFAULT 1');
migrateColumn('strategies', 'max_daily_trades_per_event', 'INTEGER NOT NULL DEFAULT 3');
migrateColumn('strategies', 'allowed_categories', 'TEXT');
migrateColumn('strategy_templates', 'max_signal_age_ms', 'INTEGER NOT NULL DEFAULT 30000');
migrateColumn('strategy_templates', 'market_cooldown_ms', 'INTEGER NOT NULL DEFAULT 900000');
migrateColumn('strategy_templates', 'match_phase_filter', "TEXT NOT NULL DEFAULT 'all'");
migrateColumn('strategy_templates', 'strict_order_size', 'INTEGER NOT NULL DEFAULT 1');
migrateColumn('strategy_templates', 'max_daily_trades_per_event', 'INTEGER NOT NULL DEFAULT 3');
migrateColumn('strategy_templates', 'allowed_categories', 'TEXT');
migrateColumn('accounts', 'strategy_template_id', 'TEXT');

db.exec(`
    DROP INDEX IF EXISTS idx_trades_account_txhash;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_trades_account_txhash_asset
        ON trades(account_id, tx_hash, asset)
        WHERE tx_hash IS NOT NULL AND asset != '';
`);

/** Legacy preset had min_target_notional=100; sizing is controlled by tier rules only. */
try {
    db.prepare('UPDATE strategies SET min_target_notional = 0 WHERE min_target_notional > 0').run();
    db.prepare('UPDATE strategy_templates SET min_target_notional = 0 WHERE min_target_notional > 0').run();
} catch {
    /* tables may not exist yet on first boot */
}

// Backfill entry_coefficient for existing rows
db.prepare(`
    UPDATE trades SET entry_coefficient = CASE WHEN price > 0 THEN 1.0 / price ELSE NULL END
    WHERE entry_coefficient IS NULL AND price > 0
`).run();

export default db;
