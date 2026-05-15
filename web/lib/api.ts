import type { Account, AccountStats, DailyPnl, OverallStats, Strategy, Trade } from './types';

const BASE = '/api';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
        headers: { 'Content-Type': 'application/json' },
        ...options,
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error((err as { error?: string }).error ?? `HTTP ${res.status}`);
    }
    return res.json() as Promise<T>;
}

export const api = {
    stats: {
        overall: () => request<OverallStats>('/stats'),
    },

    accounts: {
        list: () => request<Account[]>('/accounts'),
        get: (id: string) => request<Account & { stats: AccountStats; strategy: Strategy }>(`/accounts/${id}`),
        create: (data: Partial<Account>) => request<Account>('/accounts', { method: 'POST', body: JSON.stringify(data) }),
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
        update: (data: { strategy_id: string; rules?: unknown[]; name?: string; enabled?: boolean; default_size?: number }) =>
            request<{ success: boolean }>('/strategy/update', { method: 'POST', body: JSON.stringify(data) }),
        updateRules: (id: string, rules: unknown[]) =>
            request<unknown[]>(`/strategy/${id}/rules`, { method: 'POST', body: JSON.stringify(rules) }),
        reset: (id: string) => request<{ success: boolean }>(`/strategy/${id}/reset`, { method: 'POST' }),
    },

    paper: {
        positions: (accountId?: string) => {
            const q = accountId ? `?account_id=${accountId}` : '';
            return request<Trade[]>(`/paper/positions${q}`);
        },
    },

    balance: {
        refresh: () => request<{ success: boolean; balance: number; accounts_updated: number }>(
            '/balance/refresh', { method: 'POST' }
        ),
    },

    health: {
        detailed: () => request<{
            database: { ok: boolean; error: string | null };
            polymarket_api: { ok: boolean; error: string | null; latency_ms: number | null };
            timestamp: string;
        }>('/health/detailed'),
    },
};
