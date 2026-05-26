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

export interface StrategyWithRules extends Strategy {
    rules: StrategyRule[];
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
    sports_market_type?: string | null;
    sport_label?: string | null;
    market_category?: string | null;
    market_tags?: string[] | string | null;
    signal_lag_ms?: number | null;
}

export interface PnlHistory {
    id: string;
    account_id: string;
    trade_id: string;
    realized_pnl: number;
    unrealized_pnl: number;
    timestamp: string;
}

export interface AccountStats {
    account_id: string;
    total_trades: number;
    open_trades: number;
    closed_trades: number;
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

export interface OverallStats {
    total_real_balance: number;
    total_paper_balance: number;
    total_pnl: number;
    active_accounts: number;
    total_accounts: number;
    win_rate: number;
    total_trades: number;
    open_trades: number;
    closed_trades: number;
    win_trades: number;
    loss_trades: number;
    draw_trades: number;
}

export interface BotEvent {
    type: 'TRADE_RECEIVED' | 'TRADE_EXECUTED' | 'POSITION_OPENED' | 'POSITION_CLOSED' | 'PNL_UPDATED' | 'BALANCE_UPDATED' | 'LOG';
    timestamp: string;
    data: Record<string, unknown>;
}
