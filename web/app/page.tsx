'use client';
import { useEffect, useState, useCallback } from 'react';
import { DollarSign, TrendingUp, Users, Activity, BarChart2, Zap } from 'lucide-react';
import StatsCard from '../components/StatsCard';
import PnlChart from '../components/PnlChart';
import TradeTable from '../components/TradeTable';
import AggregateStats from '../components/AggregateStats';
import AccountSidebar from '../components/AccountSidebar';
import { api } from '../lib/api';
import { normalizeTrades } from '../lib/trade-utils';
import { useWebSocket } from '../lib/websocket';
import type { OverallStats, DailyPnl, Trade, WsEvent, AccountDashboardCard, AggregateStatsData, BotStatus } from '../lib/types';

export default function OverviewPage() {
    const [stats, setStats] = useState<OverallStats | null>(null);
    const [pnlData, setPnlData] = useState<DailyPnl[]>([]);
    const [recentTrades, setRecentTrades] = useState<Trade[]>([]);
    const [liveFeed, setLiveFeed] = useState<WsEvent[]>([]);
    const [aggregateStats, setAggregateStats] = useState<AggregateStatsData | null>(null);
    const [accountCards, setAccountCards] = useState<AccountDashboardCard[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [liveBalance, setLiveBalance] = useState<{
        total: number; available: number; proxy_address: string;
        cash_total?: number; cash_available?: number; positions_value?: number; portfolio_value?: number;
    } | null>(null);
    const [syncMessage, setSyncMessage] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [botStatus, setBotStatus] = useState<BotStatus | null>(null);

    const loadData = useCallback(async () => {
        try {
            setError(null);
            const [statsSettled, pnlSettled, tradesSettled, aggSettled, summarySettled, statusSettled] = await Promise.allSettled([
                api.stats.overall(),
                api.pnl.daily({ days: '14' }),
                api.trades.list({ limit: '10' }),
                api.accounts.aggregateStats(),
                api.accounts.dashboardSummary(),
                api.status(),
            ]);
            const statsRes = statsSettled.status === 'fulfilled' ? statsSettled.value : null;
            const pnlRes = pnlSettled.status === 'fulfilled' ? pnlSettled.value : null;
            const tradesRes = tradesSettled.status === 'fulfilled' ? tradesSettled.value : null;
            const aggRes = aggSettled.status === 'fulfilled' ? aggSettled.value : null;
            const summaryRes = summarySettled.status === 'fulfilled' ? summarySettled.value : null;
            const statusRes = statusSettled.status === 'fulfilled' ? statusSettled.value : null;

            const hardFailure = !statsRes && !pnlRes && !tradesRes;
            if (hardFailure) {
                throw new Error('API temporarily unavailable. Retrying may help.');
            }

            setBotStatus(statusRes);
            const pw = statsRes?.polymarket_wallet;
            const sw = statusRes?.polymarket_wallet;
            if (pw && pw.configured && !pw.error) {
                setLiveBalance({
                    total: pw.total,
                    available: pw.available,
                    proxy_address: pw.proxy_address,
                    cash_total: pw.cash_total,
                    cash_available: pw.cash_available,
                    positions_value: pw.positions_value,
                    portfolio_value: pw.portfolio_value,
                });
            } else if (sw && !sw.error) {
                setLiveBalance({
                    total: sw.total,
                    available: sw.available,
                    proxy_address: sw.proxy_address,
                    cash_total: sw.cash_total,
                    cash_available: sw.cash_available,
                    positions_value: sw.positions_value,
                    portfolio_value: sw.portfolio_value,
                });
            } else {
                setLiveBalance(null);
            }
            if (statsRes) setStats(statsRes);
            if (pnlRes) setPnlData(pnlRes);
            if (tradesRes) setRecentTrades(normalizeTrades(tradesRes));
            if (aggRes) setAggregateStats(aggRes);
            if (summaryRes) setAccountCards(summaryRes);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'API connection failed. Check that this instance backend is running.');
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
    useEffect(() => {
        if (!error) return;
        const id = setTimeout(() => {
            void loadData();
        }, 5000);
        return () => clearTimeout(id);
    }, [error, loadData]);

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
    const pw = stats?.polymarket_wallet;
    const realWalletAmount = pw && !pw.error
        ? (pw.portfolio_value ?? pw.total)
        : (liveBalance
            ? (liveBalance.portfolio_value ?? liveBalance.total)
            : (stats?.total_real_balance ?? 0));
    const balanceError = pw?.error ?? botStatus?.polymarket_wallet?.error;
    const balanceProxy = pw?.proxy_address || liveBalance?.proxy_address || botStatus?.polymarket_wallet?.proxy_address;
    const cashTotal = pw?.cash_total ?? liveBalance?.cash_total ?? botStatus?.polymarket_wallet?.cash_total;
    const positionsValue = pw?.positions_value ?? liveBalance?.positions_value ?? botStatus?.polymarket_wallet?.positions_value;
    const realBalanceSub = balanceError
        ? balanceError
        : balanceProxy
            ? `Portfolio · cash ${fmt(cashTotal ?? 0)} · positions ${fmt(positionsValue ?? 0)} · ${balanceProxy.substring(0, 10)}…`
            : !pw?.configured
                ? 'Задайте PRIVATE_KEY и PROXY_WALLET_ADDRESS в env-файле этого инстанса, перезапустите dashboard'
                : 'Загрузка кошелька…';

    return (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_300px] gap-6 items-start">
        <div className="space-y-6 min-w-0">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-xl font-bold text-text-primary">Overview</h1>
                    <p className="text-sm text-text-muted mt-0.5">Real-time portfolio performance</p>
                </div>
                <div className="flex gap-2">
                    <button
                        disabled={syncing}
                        onClick={async () => {
                            setSyncing(true);
                            setSyncMessage(null);
                            try {
                                const r = await api.balance.refresh();
                                setLiveBalance({
                                    total: r.total,
                                    available: r.available,
                                    proxy_address: r.proxy_address,
                                    cash_total: r.cash_total,
                                    cash_available: r.cash_available,
                                    positions_value: r.positions_value,
                                    portfolio_value: r.portfolio_value,
                                });
                                const msg = r.warning
                                    ? r.warning
                                    : r.accounts_updated > 0
                                        ? `Синхронизировано portfolio: $${r.balance.toFixed(2)} → ${r.accounts_updated} real-акк.`
                                        : `Polymarket portfolio: $${r.balance.toFixed(2)}`;
                                setSyncMessage(msg);
                                await loadData();
                            } catch (e) {
                                setSyncMessage(e instanceof Error ? e.message : 'Sync failed');
                            } finally {
                                setSyncing(false);
                            }
                        }}
                        className="text-xs px-3 py-1.5 bg-surface-2 border border-border rounded hover:border-accent-blue text-text-secondary hover:text-accent-blue transition-colors disabled:opacity-50"
                        title="Синхронизировать баланс Polymarket (pUSD) в real-аккаунты"
                    >
                        {syncing ? '…' : '↻'} Sync Balance
                    </button>
                    <button
                        onClick={async () => {
                            try {
                                await fetch('/api/market/resolve', { method: 'POST' });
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

            {syncMessage && (
                <p className={`text-xs px-3 py-2 rounded border ${
                    syncMessage.toLowerCase().includes('failed') || syncMessage.toLowerCase().includes('error') || syncMessage.includes('не задан')
                        ? 'border-yellow-500/40 bg-yellow-950/30 text-yellow-200'
                        : 'border-accent-green/40 bg-accent-green/10 text-accent-green'
                }`}>
                    {syncMessage}
                </p>
            )}

            {botStatus?.dry_run && (
                <div className="card border-amber-500/50 bg-amber-950/25 text-sm text-amber-100">
                    <p className="font-semibold">Симуляция (DRY_RUN=true) — ордера на Polymarket не отправляются</p>
                    <p className="text-xs mt-1 text-amber-200/90">
                        {(botStatus.trade_count ?? 0) > 0
                            ? `В дашборде ${botStatus.trade_count} сделок — это только БД, не ставки на сайте. `
                            : ''}
                        В env-файле этого инстанса: DRY_RUN=false, перезапуск copytrade. В терминале [LIVE], не [DRY].
                    </p>
                </div>
            )}

            {botStatus?.hint && !botStatus.dry_run && (
                <p className="text-xs px-3 py-2 rounded border border-border bg-surface-2 text-text-muted">
                    {botStatus.hint}
                </p>
            )}

            {botStatus && !botStatus.dry_run && (botStatus.trades_paper ?? 0) > 0 && (botStatus.trades_real ?? 0) === 0 && (
                <div className="card border-orange-500/50 bg-orange-950/25 text-sm text-orange-100">
                    <p className="font-semibold">Сделки только paper в БД</p>
                    <p className="text-xs mt-1">
                        Live включён, но все {botStatus.trades_paper} сделок с mode=paper. Нужен аккаунт Real.
                    </p>
                </div>
            )}

            {balanceError && (
                <div className="card border-red-500/40 bg-red-950/20 text-xs text-red-200">
                    <p className="font-semibold">Баланс Polymarket не загрузился</p>
                    <p className="mt-1 font-mono break-all">{balanceError}</p>
                    <p className="mt-2 text-red-300/80">
                        Proxy: polymarket.com/profile → скопируйте адрес кошелька в PROXY_WALLET_ADDRESS.
                        PRIVATE_KEY — ключ EOA, с которым вы входите на Polymarket.
                    </p>
                </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                <StatsCard
                    title="Polymarket Balance"
                    value={balanceError ? '—' : fmt(realWalletAmount)}
                    icon={DollarSign}
                    color="blue"
                    sub={realBalanceSub}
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
                    sub={`${stats?.closed_trades ?? 0} closed · ${stats?.open_trades ?? 0} open`}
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
                <TradeTable trades={recentTrades} />
            </div>

            <AggregateStats stats={aggregateStats} />

            <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-4">
                <div className="card text-center">
                    <p className="text-2xl font-bold text-text-primary">{stats?.total_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Total Trades</p>
                </div>
                <div className="card text-center">
                    <p className="text-2xl font-bold text-accent-yellow">{stats?.open_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Open</p>
                </div>
                <div className="card text-center">
                    <p className="text-2xl font-bold text-text-secondary">{stats?.closed_trades ?? 0}</p>
                    <p className="text-xs text-text-muted mt-1">Closed</p>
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

        <AccountSidebar accounts={accountCards} loading={loading} />
        </div>
    );
}
