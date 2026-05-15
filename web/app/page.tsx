'use client';
import { useEffect, useState, useCallback } from 'react';
import { DollarSign, TrendingUp, Users, Activity, BarChart2, Zap } from 'lucide-react';
import StatsCard from '../components/StatsCard';
import PnlChart from '../components/PnlChart';
import TradeTable from '../components/TradeTable';
import AggregateStats from '../components/AggregateStats';
import { api } from '../lib/api';
import { useWebSocket } from '../lib/websocket';
import type { OverallStats, DailyPnl, Trade, WsEvent } from '../lib/types';

export default function OverviewPage() {
    const [stats, setStats] = useState<OverallStats | null>(null);
    const [pnlData, setPnlData] = useState<DailyPnl[]>([]);
    const [recentTrades, setRecentTrades] = useState<Trade[]>([]);
    const [liveFeed, setLiveFeed] = useState<WsEvent[]>([]);
    const [aggregateStats, setAggregateStats] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadData = useCallback(async () => {
        try {
            setError(null);
            const [statsRes, pnlRes, tradesRes] = await Promise.all([
                api.stats.overall(),
                api.pnl.daily({ days: '14' }),
                api.trades.list({ limit: '10' }),
            ]);
            setStats(statsRes);
            setPnlData(pnlRes);
            setRecentTrades(tradesRes);

            // Fetch aggregate stats
            try {
                const aggRes = await fetch('/api/accounts/aggregate-stats');
                if (aggRes.ok) {
                    const aggData = await aggRes.json();
                    setAggregateStats(aggData);
                }
            } catch (_) {}
        } catch (e) {
            setError(e instanceof Error ? e.message : 'API connection failed — is the backend running on port 3001?');
        } finally { setLoading(false); }
    }, []);

    const handleWsEvent = useCallback((event: WsEvent) => {
        setLiveFeed(prev => [event, ...prev].slice(0, 20));
        if (['POSITION_CLOSED', 'PNL_UPDATED', 'BALANCE_UPDATED'].includes(event.type)) {
            void loadData();
        }
    }, [loadData]);

    useWebSocket(handleWsEvent);

    useEffect(() => { void loadData(); }, [loadData]);

    const fmt = (n: number, prefix = '$') =>
        `${prefix}${n >= 0 ? '' : '-'}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64 text-text-muted">
                <div className="text-center">
                    <div className="w-8 h-8 border-2 border-accent-blue border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                    <p>Loading dashboard...</p>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="flex items-center justify-center h-64">
                <div className="text-center max-w-md">
                    <div className="text-accent-red text-4xl mb-3">⚠️</div>
                    <p className="text-text-primary font-semibold mb-1">Backend not reachable</p>
                    <p className="text-text-muted text-sm mb-4">{error}</p>
                    <p className="text-xs text-text-muted bg-surface-2 rounded p-3 text-left font-mono">
                        Run in project root:<br/>
                        <span className="text-accent-green">npm run dashboard</span>
                    </p>
                    <button onClick={() => { setLoading(true); void loadData(); }}
                        className="mt-4 px-4 py-2 bg-accent-blue text-white rounded text-sm hover:opacity-80">
                        Retry
                    </button>
                </div>
            </div>
        );
    }

    const totalPnl = stats?.total_pnl ?? 0;

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-xl font-bold text-text-primary">Overview</h1>
                    <p className="text-sm text-text-muted mt-0.5">Real-time portfolio performance</p>
                </div>
                <div className="flex gap-2">
                    <button
                        onClick={async () => {
                            try { await api.balance.refresh(); await loadData(); } catch (_) {}
                        }}
                        className="text-xs px-3 py-1.5 bg-surface-2 border border-border rounded hover:border-accent-blue text-text-secondary hover:text-accent-blue transition-colors"
                        title="Sync real wallet balance from Polymarket"
                    >
                        ↻ Sync Balance
                    </button>
                    <button
                        onClick={async () => {
                            try {
                                await fetch('http://localhost:3001/api/market/resolve', { method: 'POST' });
                                await loadData();
                            } catch (_) {}
                        }}
                        className="text-xs px-3 py-1.5 bg-accent-blue text-white rounded hover:opacity-80 transition-opacity"
                        title="Manually check if any markets have resolved"
                    >
                        Resolve Markets
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                <StatsCard
                    title="Real Balance"
                    value={fmt(stats?.total_real_balance ?? 0)}
                    icon={DollarSign}
                    color="blue"
                    sub="live wallet"
                />
                <StatsCard
                    title="Paper Balance"
                    value={fmt(stats?.total_paper_balance ?? 0)}
                    icon={DollarSign}
                    color="purple"
                    sub="simulated"
                />
                <StatsCard
                    title="Total PnL"
                    value={`${totalPnl >= 0 ? '+' : ''}${fmt(totalPnl)}`}
                    icon={TrendingUp}
                    color={totalPnl >= 0 ? 'green' : 'red'}
                    sub="realized + unrealized"
                />
                <StatsCard
                    title="Active Accounts"
                    value={stats?.active_accounts ?? 0}
                    icon={Users}
                    color="default"
                    sub={`of ${stats?.total_accounts ?? 0} total`}
                />
                <StatsCard
                    title="Win Rate"
                    value={`${(stats?.win_rate ?? 0).toFixed(1)}%`}
                    icon={BarChart2}
                    color={(stats?.win_rate ?? 0) >= 50 ? 'green' : 'red'}
                    sub={`${stats?.total_trades ?? 0} closed trades`}
                />
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <div className="xl:col-span-2 card">
                    <div className="flex items-center justify-between mb-4">
                        <h2 className="text-sm font-semibold text-text-primary">PnL — Last 14 Days</h2>
                        <span className={`text-xs font-medium ${totalPnl >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                            {totalPnl >= 0 ? '+' : ''}{fmt(totalPnl)}
                        </span>
                    </div>
                    <PnlChart data={pnlData} height={220} />
                </div>

                <div className="card">
                    <div className="flex items-center gap-2 mb-3">
                        <Zap size={14} className="text-accent-yellow" />
                        <h2 className="text-sm font-semibold text-text-primary">Live Feed</h2>
                    </div>
                    <div className="space-y-2 max-h-[220px] overflow-y-auto">
                        {liveFeed.length === 0 ? (
                            <p className="text-xs text-text-muted py-4 text-center">Waiting for events...</p>
                        ) : (
                            liveFeed.map((ev, i) => (
                                <div key={i} className="flex items-start gap-2 text-xs">
                                    <span className={`mt-0.5 w-2 h-2 rounded-full flex-shrink-0 ${
                                        ev.type === 'POSITION_OPENED' ? 'bg-accent-green' :
                                        ev.type === 'POSITION_CLOSED' ? 'bg-accent-blue' :
                                        ev.type === 'TRADE_RECEIVED' ? 'bg-accent-yellow' :
                                        'bg-text-muted'
                                    }`} />
                                    <div className="min-w-0">
                                        <p className="text-text-secondary">{ev.type.replace(/_/g, ' ')}</p>
                                        <p className="text-text-muted truncate">
                                            {typeof ev.data.market === 'string' ? ev.data.market :
                                             typeof ev.data.message === 'string' ? ev.data.message :
                                             new Date(ev.timestamp).toLocaleTimeString()}
                                        </p>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>

            <div className="card">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-semibold text-text-primary">Recent Trades</h2>
                    <a href="/trades" className="text-xs text-accent-blue hover:underline">View all →</a>
                </div>
                <TradeTable trades={recentTrades} compact />
            </div>

            <AggregateStats stats={aggregateStats} />

            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
                <div className="card text-center">
                    <p className="text-2xl font-bold text-text-primary">{stats?.total_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Total Trades</p>
                </div>
                <div className="card text-center">
                    <p className="text-2xl font-bold text-accent-yellow">{stats?.open_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Open</p>
                </div>
                <div className="card text-center">
                    <p className="text-2xl font-bold text-accent-green">{stats?.win_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Wins</p>
                </div>
                <div className="card text-center">
                    <p className="text-2xl font-bold text-accent-red">{stats?.loss_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Losses</p>
                </div>
                <div className="card text-center">
                    <p className="text-2xl font-bold text-accent-orange">{stats?.draw_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Draws</p>
                </div>
                <div className="card text-center">
                    <p className={`text-2xl font-bold ${(stats?.win_rate ?? 0) >= 50 ? 'text-accent-green' : 'text-accent-red'}`}>
                        {(stats?.win_rate ?? 0).toFixed(1)}%
                    </p>
                    <p className="text-xs text-text-muted mt-1">Win Rate</p>
                </div>
            </div>
        </div>
    );
}
