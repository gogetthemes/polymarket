import type { Account, AccountDetail, AccountStats, AccountDashboardCard, AggregateStatsData, DailyPnl, OverallStats, Strategy, StrategyTemplate, Trade, BotStatus } from './types';

const BASE = '/api';
const REQUEST_TIMEOUT_MS = 10000;
const MAX_RETRIES = 2;

function shouldRetryHttp(status: number): boolean {
    return status >= 500 || status === 429;
}

function isTransientFetchError(error: unknown): boolean {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    return (
        msg.includes('failed to fetch') ||
        msg.includes('networkerror') ||
        msg.includes('load failed') ||
        msg.includes('network request failed') ||
        msg.includes('abort')
    );
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
    let attempt = 0;
    while (true) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
            const res = await fetch(`${BASE}${path}`, {
                headers: { 'Content-Type': 'application/json' },
                ...options,
                signal: controller.signal,
            });
            if (!res.ok) {
                if (attempt < MAX_RETRIES && shouldRetryHttp(res.status)) {
                    attempt++;
                    continue;
                }
                const err = await res.json().catch(() => ({ error: res.statusText }));
                throw new Error((err as { error?: string }).error ?? `HTTP ${res.status}`);
            }
            return res.json() as Promise<T>;
        } catch (error) {
            if (attempt < MAX_RETRIES && isTransientFetchError(error)) {
                attempt++;
                continue;
            }
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }
}

export const api = {
    stats: {
        overall: () => request<OverallStats>('/stats'),
    },

    accounts: {
        list: () => request<Account[]>('/accounts'),
        get: (id: string) => request<AccountDetail>(`/accounts/${id}`),
        create: (data: Partial<Account> & { default_order_size?: number; strategy_template_id?: string; strategy_name?: string }) =>
            request<Account>('/accounts', { method: 'POST', body: JSON.stringify(data) }),
        aggregateStats: () => request<AggregateStatsData>('/accounts/aggregate-stats'),
        dashboardSummary: () => request<AccountDashboardCard[]>('/accounts/dashboard-summary'),
        applyStrategy: (id: string, strategy_template_id: string) =>
            request<{ success: boolean; strategy: Strategy }>(`/accounts/${id}/apply-strategy`, {
                method: 'POST',
                body: JSON.stringify({ strategy_template_id }),
            }),
        update: (id: string, data: Partial<Account>) =>
            request<Account>(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
        delete: (id: string) => request<{ success: boolean }>(`/accounts/${id}`, { method: 'DELETE' }),
        pause: (id: string) => request<Account>(`/accounts/${id}/pause`, { method: 'POST' }),
        resume: (id: string) => request<Account>(`/accounts/${id}/resume`, { method: 'POST' }),
        reset: (id: string) => request<{ success: boolean }>(`/accounts/${id}/reset`, { method: 'POST' }),
        stats: (id: string) => request<AccountStats>(`/accounts/${id}/stats`),
        trades: (id: string, params?: Record<string, string>) => {
            const q = params ? '?' + new URLSearchParams(params).toString() : '';
            return request<Trade[]>(`/accounts/${id}/trades${q}`);
        },
    },

    trades: {
        list: (params?: Record<string, string>) => {
            const q = params ? '?' + new URLSearchParams(params).toString() : '';
            return request<Trade[]>(`/trades${q}`);
        },
        get: (id: string) => request<Trade>(`/trades/${id}`),
        summary: () => request<Record<string, number>>('/trades/stats/summary'),
        topMarkets: (params?: Record<string, string>) => {
            const q = params ? '?' + new URLSearchParams(params).toString() : '';
            return request<Array<{ market: string; trade_count: number; total_pnl: number }>>(`/trades/stats/top-markets${q}`);
        },
    },

    pnl: {
        overall: () => request<OverallStats>('/pnl/stats'),
        daily: (params?: Record<string, string>) => {
            const q = params ? '?' + new URLSearchParams(params).toString() : '';
            return request<DailyPnl[]>(`/pnl/daily${q}`);
        },
        account: (id: string, params?: Record<string, string>) => {
            const q = params ? '?' + new URLSearchParams(params).toString() : '';
            return request<DailyPnl[]>(`/pnl/account/${id}${q}`);
        },
        accountStats: (id: string) => request<AccountStats>(`/pnl/account/${id}/stats`),
        byWallet: (id: string) =>
            request<Array<{ source_wallet: string; total_pnl: number; trade_count: number }>>(`/pnl/account/${id}/by-wallet`),
        history: (params?: Record<string, string>) => {
            const q = params ? '?' + new URLSearchParams(params).toString() : '';
            return request<unknown[]>(`/pnl/history${q}`);
        },
    },

    strategy: {
        list: () => request<Strategy[]>('/strategies'),
        getForAccount: (accountId: string) => request<Strategy>(`/strategy/account/${accountId}`),
        get: (id: string) => request<Strategy>(`/strategy/${id}`),
        update: (data: {
            strategy_id: string; rules?: unknown[]; name?: string; enabled?: boolean;
            default_size?: number;
            min_coefficient?: number; max_coefficient?: number;
            min_entry_price?: number; max_entry_price?: number;
            min_target_notional?: number; max_target_notional?: number;
            max_signal_age_ms?: number; market_cooldown_ms?: number;
            match_phase_filter?: 'all' | 'prematch' | 'live';
            strict_order_size?: boolean | number;
            max_daily_trades_per_event?: number;
            allowed_categories?: string[] | string | null;
        }) => request<{ success: boolean }>('/strategy/update', { method: 'POST', body: JSON.stringify(data) }),
        updateRules: (id: string, rules: unknown[]) =>
            request<unknown[]>(`/strategy/${id}/rules`, { method: 'POST', body: JSON.stringify(rules) }),
        reset: (id: string) => request<{ success: boolean }>(`/strategy/${id}/reset`, { method: 'POST' }),
        templates: {
            list: () => request<StrategyTemplate[]>('/strategy/templates'),
            get: (id: string) => request<StrategyTemplate>(`/strategy/templates/${id}`),
            create: (data: {
                name: string; default_size?: number;
                min_coefficient?: number; max_coefficient?: number;
                min_entry_price?: number; max_entry_price?: number;
                min_target_notional?: number; max_target_notional?: number;
                strict_order_size?: boolean | number;
                max_daily_trades_per_event?: number;
                allowed_categories?: string[] | string | null;
            }) => request<StrategyTemplate>('/strategy/templates', { method: 'POST', body: JSON.stringify(data) }),
            update: (id: string, data: Omit<Partial<StrategyTemplate>, 'rules'> & {
                rules?: Array<{
                    min_trade_size: number; max_trade_size: number;
                    order_size_usd: number; priority: number;
                }>;
            }) =>
                request<StrategyTemplate>(`/strategy/templates/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
            delete: (id: string) => request<{ success: boolean }>(`/strategy/templates/${id}`, { method: 'DELETE' }),
            reset: (id: string) => request<StrategyTemplate>(`/strategy/templates/${id}/reset`, { method: 'POST' }),
            apply: (templateId: string, account_id: string) =>
                request<{ success: boolean }>(`/strategy/templates/${templateId}/apply`, {
                    method: 'POST',
                    body: JSON.stringify({ account_id }),
                }),
        },
    },

    paper: {
        positions: (accountId?: string) => {
            const q = accountId ? `?account_id=${accountId}` : '';
            return request<Trade[]>(`/paper/positions${q}`);
        },
    },

    balance: {
        live: () => request<{
            proxy_address: string;
            total: number;
            available: number;
            allowance: number;
            cash_total: number;
            cash_available: number;
            positions_value: number;
            portfolio_value: number;
        }>('/balance/live'),
        refresh: () => request<{
            success: boolean;
            balance: number;
            total: number;
            available: number;
            allowance: number;
            cash_total: number;
            cash_available: number;
            positions_value: number;
            portfolio_value: number;
            proxy_address: string;
            accounts_updated: number;
            warning?: string;
        }>('/balance/refresh', { method: 'POST' }),
    },

    health: {
        detailed: () => request<{
            database: { ok: boolean; error: string | null };
            polymarket_api: { ok: boolean; error: string | null; latency_ms: number | null };
            timestamp: string;
        }>('/health/detailed'),
    },

    status: () => request<BotStatus>('/status'),
};
