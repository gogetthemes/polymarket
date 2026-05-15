'use client';
import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Pause, Play, RotateCcw } from 'lucide-react';
import PnlChart from '../../../components/PnlChart';
import TradeTable from '../../../components/TradeTable';
import StatsCard from '../../../components/StatsCard';
import { TrendingUp, BarChart2, DollarSign, Activity } from 'lucide-react';
import { api } from '../../../lib/api';
import type { Account, AccountStats, DailyPnl, Strategy, Trade } from '../../../lib/types';

export default function AccountDetailPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const [account, setAccount] = useState<Account | null>(null);
    const [stats, setStats] = useState<AccountStats | null>(null);
    const [strategy, setStrategy] = useState<Strategy | null>(null);
    const [pnlData, setPnlData] = useState<DailyPnl[]>([]);
    const [trades, setTrades] = useState<Trade[]>([]);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        try {
            const [detail, pnl, tradeList] = await Promise.all([
                api.accounts.get(id),
                api.pnl.account(id, { days: '30' }),
                api.accounts.trades(id, { limit: '20' }),
            ]);
            setAccount(detail);
            setStats(detail.stats);
            setStrategy(detail.strategy);
            setPnlData(pnl);
            setTrades(tradeList);
        } catch (_) {}
        finally { setLoading(false); }
    }, [id]);

    useEffect(() => { void load(); }, [load]);

    async function togglePause() {
        if (!account) return;
        if (account.is_active) await api.accounts.pause(account.id);
        else await api.accounts.resume(account.id);
        await load();
    }

    async function handleReset() {
        if (!account || !confirm('Reset paper account?')) return;
        await api.accounts.reset(account.id);
        await load();
    }

    if (loading) return <div className="text-center py-16 text-text-muted">Loading...</div>;
    if (!account) return <div className="text-center py-16 text-text-muted">Account not found</div>;

    const pnl = stats?.total_pnl ?? 0;

    return (
        <div className="space-y-5">
            <div className="flex items-center gap-4">
                <button className="p-1.5 rounded-md hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors" onClick={() => router.back()}>
                    <ArrowLeft size={16} />
                </button>
                <div className="flex-1">
                    <div className="flex items-center gap-2">
                        <h1 className="text-xl font-bold text-text-primary">{account.name}</h1>
                        <span className={account.mode === 'real' ? 'badge-green' : 'badge-blue'}>{account.mode.toUpperCase()}</span>
                        <span className={account.is_active ? 'badge-green' : 'badge-gray'}>{account.is_active ? 'Active' : 'Paused'}</span>
                    </div>
                    {account.wallet_address && (
                        <p className="text-xs text-text-muted mt-0.5 font-mono">{account.wallet_address}</p>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <button className="btn-ghost flex items-center gap-2" onClick={() => { void togglePause(); }}>
                        {account.is_active ? <><Pause size={14} /> Pause</> : <><Play size={14} /> Resume</>}
                    </button>
                    {account.mode === 'paper' && (
                        <button className="btn-ghost flex items-center gap-2" onClick={() => { void handleReset(); }}>
                            <RotateCcw size={14} /> Reset
                        </button>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatsCard title="Balance" value={`$${account.current_balance.toFixed(2)}`} icon={DollarSign} color="blue" sub={`Initial: $${account.initial_balance.toFixed(2)}`} />
                <StatsCard title="Total PnL" value={`${pnl >= 0 ? '+' : ''}$${Math.abs(pnl).toFixed(4)}`} icon={TrendingUp} color={pnl >= 0 ? 'green' : 'red'} sub={`ROI: ${stats?.roi.toFixed(2) ?? '—'}%`} />
                <StatsCard title="Win Rate" value={`${stats?.win_rate.toFixed(1) ?? '—'}%`} icon={BarChart2} color={(stats?.win_rate ?? 0) >= 50 ? 'green' : 'red'} sub={`${stats?.winning_trades ?? 0}W / ${stats?.losing_trades ?? 0}L`} />
                <StatsCard title="Trades" value={stats?.total_trades ?? 0} icon={Activity} color="default" sub={`Capital: $${stats?.invested_capital.toFixed(2) ?? '—'}`} />
            </div>

            <div className="card">
                <h2 className="text-sm font-semibold text-text-primary mb-4">PnL — 30 Days</h2>
                <PnlChart data={pnlData} height={200} />
            </div>

            {strategy && (
                <div className="card">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-text-primary">Strategy: {strategy.name}</h2>
                        <span className={strategy.enabled ? 'badge-green' : 'badge-gray'}>{strategy.enabled ? 'Enabled' : 'Disabled'}</span>
                    </div>
                    {strategy.rules.length > 0 ? (
                        <div className="overflow-x-auto">
                            <table className="text-sm w-full">
                                <thead>
                                    <tr className="border-b border-border text-left">
                                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium">Min ($)</th>
                                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium">Max ($)</th>
                                        <th className="pb-2 text-xs text-text-muted font-medium">Order Size ($)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {strategy.rules.map((r) => (
                                        <tr key={r.id} className="border-b border-border/50">
                                            <td className="py-2 pr-4 text-text-secondary">{r.min_trade_size}</td>
                                            <td className="py-2 pr-4 text-text-secondary">{r.max_trade_size}</td>
                                            <td className="py-2 text-accent-blue font-medium">${r.order_size_usd}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <p className="text-text-muted text-xs">Default size: ${strategy.default_size}</p>
                    )}
                </div>
            )}

            {account.source_wallets.length > 0 && (
                <div className="card">
                    <h2 className="text-sm font-semibold text-text-primary mb-3">Copying Wallets ({account.source_wallets.length})</h2>
                    <div className="space-y-1.5">
                        {account.source_wallets.map((w) => (
                            <p key={w} className="text-xs font-mono text-text-secondary bg-bg-secondary px-3 py-1.5 rounded border border-border">{w}</p>
                        ))}
                    </div>
                </div>
            )}

            <div className="card">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-semibold text-text-primary">Recent Trades</h2>
                    <a href="/trades" className="text-xs text-accent-blue hover:underline">View all →</a>
                </div>
                <TradeTable trades={trades} />
            </div>
        </div>
    );
}
