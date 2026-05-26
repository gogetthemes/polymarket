export type AccountMode = 'real' | 'paper';
export type TradeStatus = 'RECEIVED' | 'EXECUTED' | 'OPEN' | 'CLOSED' | 'WIN' | 'LOSS' | 'DRAW';
export type TradeSide = 'BUY' | 'SELL';

export interface Account {
    id: string;
    name: string;
    wallet_address: string;
    source_wallets: string[];
    mode: AccountMode;
    initial_balance: number;
    current_balance: number;
    is_active: boolean;
    created_at: string;
    strategy_template_id?: string | null;
}

export interface Strategy {
    id: string;
    account_id: string;
    name: string;
    enabled: boolean;
    default_size: number;
    min_coefficient?: number;
    max_coefficient?: number;
    min_entry_price?: number;
    max_entry_price?: number;
    min_target_notional?: number;
    max_target_notional?: number;
    max_signal_age_ms?: number;
    market_cooldown_ms?: number;
    match_phase_filter?: 'all' | 'prematch' | 'live';
    strict_order_size?: boolean | number;
    max_daily_trades_per_event?: number;
    allowed_categories?: string[] | string | null;
    rules: StrategyRule[];
}

export interface StrategyRule {
    id: string;
    strategy_id: string;
    min_trade_size: number;
    max_trade_size: number;
    min_coefficient?: number;
    max_coefficient?: number;
    min_entry_price?: number;
    max_entry_price?: number;
    order_size_usd: number;
    priority: number;
}

export interface StrategyTemplate {
    id: string;
    name: string;
    default_size: number;
    min_coefficient: number;
    max_coefficient: number;
    min_entry_price?: number;
    max_entry_price?: number;
    min_target_notional?: number;
    max_target_notional?: number;
    max_signal_age_ms?: number;
    market_cooldown_ms?: number;
    match_phase_filter?: 'all' | 'prematch' | 'live';
    strict_order_size?: boolean | number;
    max_daily_trades_per_event?: number;
    allowed_categories?: string[] | string | null;
    created_at: string;
    rules: StrategyRule[];
}

export interface AccountDashboardCard {
    id: string;
    name: string;
    mode: string;
    is_active: boolean;
    balance: number;
    initial_balance: number;
    total_pnl: number;
    win_rate: number;
    open_trades: number;
    win_trades: number;
    loss_trades: number;
    closed_trades: number;
    total_trades: number;
    avg_entry_coefficient: number | null;
    strategy_name: string;
    account_created_at: string;
    bot_active: boolean;
    bot_uptime_seconds: number | null;
}

export interface Trade {
    id: string;
    account_id: string;
    source_wallet: string;
    asset: string;
    condition_id?: string;
    market_slug?: string;
    market: string;
    outcome: string;
    side: TradeSide;
    price: number;
    size: number;
    notional_value: number;
    status: TradeStatus;
    entry_time: string;
    exit_time?: string;
    end_date?: string;
    tx_hash?: string;
    mode: AccountMode;
    exit_price?: number;
    entry_coefficient?: number;
    realized_pnl?: number;
    match_phase?: 'prematch' | 'live' | 'unknown';
    total_side?: 'over' | 'under' | null;
    total_line?: number | null;
    bet_type?: string;
    sport_label?: string | null;
    market_category?: string | null;
    market_tags?: string[] | string | null;
    signal_lag_ms?: number | null;
}

export interface AccountStats {
    account_id: string;
    total_trades: number;
    open_trades?: number;
    closed_trades?: number;
    winning_trades: number;
    losing_trades: number;
    win_rate: number;
    total_pnl: number;
    realized_pnl: number;
    unrealized_pnl: number;
    roi: number;
    invested_capital: number;
    avg_entry_coefficient?: number | null;
}

export interface DailyPnl {
    date: string;
    realized_pnl: number;
    unrealized_pnl: number;
    total_pnl: number;
}

export interface PolymarketWalletBalance {
    configured?: boolean;
    proxy_address: string;
    total: number;
    available: number;
    allowance?: number;
    cash_total?: number;
    cash_available?: number;
    positions_value?: number;
    portfolio_value?: number;
    error?: string;
}

export interface AccountDetail extends Account {
    stats: AccountStats;
    strategy: Strategy;
    polymarket_wallet?: PolymarketWalletBalance | null;
    polymarket_wallet_error?: string;
}

export interface OverallStats {
    /** Polymarket pUSD on proxy wallet (CLOB), independent of dashboard accounts */
    polymarket_wallet?: PolymarketWalletBalance | null;
    /** Sum of real-mode account balances in DB (may be 0 if no real accounts) */
    accounts_real_balance?: number;
    total_real_balance: number;
    total_paper_balance: number;
    total_pnl: number;
    active_accounts: number;
    total_accounts: number;
    win_rate: number;
    total_trades: number;
    open_trades: number;
    closed_trades?: number;
    win_trades: number;
    loss_trades: number;
    draw_trades: number;
}

export interface AggregateStatsData {
    total_accounts: number;
    active_accounts: number;
    total_balance: number;
    total_initial_balance: number;
    total_trades: number;
    total_volume: number;
    open_trades: number;
    closed_trades?: number;
    win_trades: number;
    loss_trades: number;
    draw_trades: number;
    total_pnl: number;
    win_rate: number;
    roi: number;
}

export interface BotStatus {
    database_path: string;
    trade_count: number;
    pending_count: number;
    account_count: number;
    copytrade_active: boolean;
    copytrade_last_seen: string | null;
    copytrade_seconds_ago: number | null;
    config_wallets: string[];
    watched_wallets?: string[];
    accounts: Array<{ name: string; mode: string; is_active: boolean; source_wallets: string[] }>;
    dry_run?: boolean;
    live_trading?: boolean;
    trades_paper?: number;
    trades_real?: number;
    polymarket_wallet?: {
        total: number;
        available: number;
        proxy_address: string;
        cash_total?: number;
        cash_available?: number;
        positions_value?: number;
        portfolio_value?: number;
        error?: string;
    } | null;
    hint?: string;
}

export interface WsEvent {
    type: 'TRADE_RECEIVED' | 'TRADE_EXECUTED' | 'POSITION_OPENED' | 'POSITION_CLOSED' | 'PNL_UPDATED' | 'BALANCE_UPDATED' | 'LOG' | 'CONNECTED';
    timestamp: string;
    data: Record<string, unknown>;
}
