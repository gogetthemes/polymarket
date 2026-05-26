'use client';
import { useEffect, useState, useCallback } from 'react';
import { Search, Filter, AlertCircle } from 'lucide-react';
import TradeTable from '../../components/TradeTable';
import { api } from '../../lib/api';
import { normalizeTrades } from '../../lib/trade-utils';
import type { Account, Trade } from '../../lib/types';

interface DashboardStatus {
    database_path: string;
    trade_count: number;
    pending_count?: number;
    account_count: number;
    copytrade_active?: boolean;
    accounts?: Array<{ name: string; mode: string; is_active: boolean; source_wallets: string[] }>;
    config_wallets?: string[];
    trades_by_status: Array<{ status: string; count: number }>;
    hint?: string;
}

export default function TradesPage() {
    const [trades, setTrades] = useState<Trade[]>([]);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [dbStatus, setDbStatus] = useState<DashboardStatus | null>(null);
    const [filters, setFilters] = useState({
        account_id: '', status: '', side: '', mode: '', market: '', limit: '500',
    });

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const params: Record<string, string> = {};
            if (filters.account_id) params.account_id = filters.account_id;
            if (filters.status) params.status = filters.status;
            if (filters.side) params.side = filters.side;
            if (filters.mode) params.mode = filters.mode;
            if (filters.market) params.market = filters.market;
            params.limit = filters.limit;

            const [tradesRes, accountsRes, statusRes] = await Promise.all([
                api.trades.list(params),
                api.accounts.list(),
                fetch('/api/status').then(r => r.ok ? r.json() as Promise<DashboardStatus> : null).catch(() => null),
            ]);

            setTrades(normalizeTrades(tradesRes));
            setAccounts(accountsRes);
            setDbStatus(statusRes);
        } catch (e) {
            setLoadError(e instanceof Error ? e.message : 'Failed to load trades');
            setTrades([]);
        } finally {
            setLoading(false);
        }
    }, [filters]);

    useEffect(() => { void load(); }, [load]);

    const openTrades = trades.filter(t => t.status === 'OPEN' || t.status === 'RECEIVED' || t.status === 'EXECUTED').length;
    const closedTrades = trades.filter(t => ['CLOSED', 'WIN', 'LOSS', 'DRAW'].includes(t.status)).length;
    const totalPnl = trades.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);

    const dbEmpty = dbStatus && dbStatus.trade_count === 0 && (dbStatus.pending_count ?? 0) === 0;
    const uiEmpty = !loading && trades.length === 0 && !loadError;
    const noAccountsConfigured = dbStatus && dbStatus.account_count === 0;
    const walletsMismatch = dbStatus && dbStatus.config_wallets?.length && dbStatus.accounts?.length
        && !dbStatus.accounts.some(a =>
            a.source_wallets.some(sw =>
                dbStatus.config_wallets!.some(cw => cw.toLowerCase() === sw.toLowerCase())
            )
        );

    return (
        <div className="space-y-5">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-xl font-bold text-text-primary">Trades</h1>
                    <p className="text-sm text-text-muted">
                        {loading ? 'Loading...' : `${trades.length} shown · ${openTrades} open · ${closedTrades} closed`}
                        {dbStatus ? ` · DB: ${dbStatus.trade_count} total` : ''}
                    </p>
                </div>
                <span className={`text-sm font-medium ${totalPnl >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                    Total PnL: {totalPnl >= 0 ? '+' : ''}${totalPnl.toFixed(4)}
                </span>
            </div>

            {loadError && (
                <div className="card border-accent-red/50 bg-red-950/20 flex gap-3 items-start">
                    <AlertCircle className="text-accent-red shrink-0 mt-0.5" size={18} />
                    <div>
                        <p className="text-sm font-medium text-accent-red">API error</p>
                        <p className="text-xs text-text-muted mt-1">{loadError}</p>
                        <p className="text-xs text-text-muted mt-2">Run <code className="text-accent-green">npm run dashboard</code> in project root, then refresh.</p>
                    </div>
                </div>
            )}

            {uiEmpty && dbEmpty && (
                <div className="card border-accent-yellow/40 bg-yellow-950/10">
                    <p className="text-sm font-medium text-accent-yellow">
                        {dbStatus?.copytrade_active === false
                            ? 'Copytrade bot is not running'
                            : 'Terminal shows copies, but database is empty'}
                    </p>
                    {dbStatus?.hint && <p className="text-xs text-text-muted mt-2">{dbStatus.hint}</p>}
                    <ul className="text-xs text-text-muted mt-2 space-y-1 list-disc list-inside">
                        <li>Restart <code>npm run dashboard</code> and <code>npm run copytrade</code> from the same folder</li>
                        <li>Bot log must show <code>[Dashboard] Saved OPEN</code> — if you see <code>NOT written to DB</code>, restart with latest code</li>
                        <li>Run <code>npm run copytrade</code> from the same folder as the DB path above</li>
                    </ul>
                    {dbStatus?.database_path && (
                        <p className="text-xs font-mono text-text-muted mt-3 break-all">DB: {dbStatus.database_path}</p>
                    )}
                    {dbStatus?.config_wallets && dbStatus.config_wallets.length > 0 && (
                        <p className="text-xs font-mono text-text-muted mt-1 break-all">config: {dbStatus.config_wallets.join(', ')}</p>
                    )}
                </div>
            )}

            {uiEmpty && dbStatus && dbStatus.trade_count > 0 && (
                <div className="card border-accent-yellow/40 bg-yellow-950/10">
                    <p className="text-sm font-medium text-accent-yellow">
                        {dbStatus.trade_count} trades in DB, but filters hide them — reset filters (All Status / All Modes)
                    </p>
                </div>
            )}

            <div className="card">
                <div className="flex items-center gap-2 mb-3">
                    <Filter size={14} className="text-text-muted" />
                    <span className="text-xs text-text-muted font-medium uppercase tracking-wider">Filters</span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    <select className="input text-xs" value={filters.account_id} onChange={e => setFilters(f => ({...f, account_id: e.target.value}))}>
                        <option value="">All Accounts</option>
                        {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                    <select className="input text-xs" value={filters.status} onChange={e => setFilters(f => ({...f, status: e.target.value}))}>
                        <option value="">All Status</option>
                        <option value="OPEN">Open</option>
                        <option value="CLOSED">Closed</option>
                        <option value="EXECUTED">Executed</option>
                        <option value="RECEIVED">Received</option>
                        <option value="WIN">Win</option>
                        <option value="LOSS">Loss</option>
                        <option value="DRAW">Draw</option>
                    </select>
                    <select className="input text-xs" value={filters.side} onChange={e => setFilters(f => ({...f, side: e.target.value}))}>
                        <option value="">Both Sides</option>
                        <option value="BUY">Buy</option>
                        <option value="SELL">Sell</option>
                    </select>
                    <select className="input text-xs" value={filters.mode} onChange={e => setFilters(f => ({...f, mode: e.target.value}))}>
                        <option value="">All Modes</option>
                        <option value="paper">Paper</option>
                        <option value="real">Real</option>
                    </select>
                    <div className="relative">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
                        <input className="input text-xs pl-7" placeholder="Market search..." value={filters.market} onChange={e => setFilters(f => ({...f, market: e.target.value}))} />
                    </div>
                    <select className="input text-xs" value={filters.limit} onChange={e => setFilters(f => ({...f, limit: e.target.value}))}>
                        <option value="50">50 rows</option>
                        <option value="100">100 rows</option>
                        <option value="250">250 rows</option>
                        <option value="500">500 rows</option>
                        <option value="1000">1000 rows</option>
                    </select>
                </div>
            </div>

            <div className="card">
                {loading ? (
                    <div className="text-center py-12 text-text-muted">Loading...</div>
                ) : (
                    <TradeTable trades={trades} />
                )}
            </div>
        </div>
    );
}