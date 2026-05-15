'use client';
import { useEffect, useState, useCallback } from 'react';
import { FlaskConical, TrendingUp, TrendingDown, DollarSign, RotateCcw } from 'lucide-react';
import PnlChart from '../../components/PnlChart';
import { api } from '../../lib/api';
import { useWebSocket } from '../../lib/websocket';
import type { Account, AccountStats, DailyPnl, Trade, WsEvent } from '../../lib/types';

export default function PaperPage() {
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [selectedId, setSelectedId] = useState('');
    const [stats, setStats] = useState<AccountStats | null>(null);
    const [pnlData, setPnlData] = useState<DailyPnl[]>([]);
    const [positions, setPositions] = useState<Trade[]>([]);
    const [loading, setLoading] = useState(false);

    const loadData = useCallback(async (accountId: string) => {
        if (!accountId) return;
        setLoading(true);
        try {
            const [s, pnl, pos] = await Promise.all([
                api.pnl.accountStats(accountId),
                api.pnl.account(accountId, { days: '30' }),
                api.paper.positions(accountId),
            ]);
            setStats(s);
            setPnlData(pnl);
            setPositions(pos);
        } catch (_) {}
        finally { setLoading(false); }
    }, []);

    const loadAccounts = useCallback(async () => {
        const all = await api.accounts.list();
        const paperAccounts = all.filter(a => a.mode === 'paper');
        setAccounts(paperAccounts);
        if (paperAccounts.length > 0 && !selectedId) {
            setSelectedId(paperAccounts[0].id);
        }
    }, [selectedId]);

    useEffect(() => { void loadAccounts(); }, [loadAccounts]);

    useEffect(() => {
        if (selectedId) void loadData(selectedId);
    }, [selectedId, loadData]);

    const handleWsEvent = useCallback((event: WsEvent) => {
        if (['POSITION_OPENED', 'POSITION_CLOSED', 'PNL_UPDATED', 'BALANCE_UPDATED'].includes(event.type)) {
            if (selectedId) void loadData(selectedId);
        }
    }, [selectedId, loadData]);

    useWebSocket(handleWsEvent);

    async function handleReset() {
        if (!selectedId || !confirm('Reset paper account to initial balance? All open positions will be closed.')) return;
        await api.accounts.reset(selectedId);
        await loadData(selectedId);
        await loadAccounts();
    }

    const selectedAccount = accounts.find(a => a.id === selectedId);
    const pnlColor = (v?: number) => !v ? 'text-text-muted' : v > 0 ? 'text-accent-green' : 'text-accent-red';

    return (
        <div className="space-y-5">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <FlaskConical className="text-accent-blue" size={20} />
                    <div>
                        <h1 className="text-xl font-bold text-text-primary">Paper Trading</h1>
                        <p className="text-sm text-text-muted">Simulated positions and PnL</p>
                    </div>
                </div>
                {selectedId && (
                    <button className="btn-ghost flex items-center gap-2" onClick={() => { void handleReset(); }}>
                        <RotateCcw size={14} /> Reset Account
                    </button>
                )}
            </div>

            {accounts.length === 0 ? (
                <div className="card text-center py-16">
                    <p className="text-text-muted mb-2">No paper accounts found</p>
                    <a href="/accounts" className="text-accent-blue text-sm hover:underline">Create a paper account →</a>
                </div>
            ) : (
                <>
                    <div className="flex items-center gap-3">
                        <label className="text-xs text-text-muted">Account:</label>
                        <select className="input max-w-xs" value={selectedId} onChange={e => setSelectedId(e.target.value)}>
                            {accounts.map(a => (
                                <option key={a.id} value={a.id}>{a.name}</option>
                            ))}
                        </select>
                        {selectedAccount && (
                            <span className={`text-sm font-medium ${selectedAccount.is_active ? 'text-accent-green' : 'text-text-muted'}`}>
                                {selectedAccount.is_active ? 'Active' : 'Paused'}
                            </span>
                        )}
                    </div>

                    {selectedAccount && (
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            <div className="card">
                                <div className="flex items-center gap-2 mb-1">
                                    <DollarSign size={14} className="text-accent-blue" />
                                    <p className="text-xs text-text-muted uppercase tracking-wider">Balance</p>
                                </div>
                                <p className="text-xl font-bold text-text-primary">${selectedAccount.current_balance.toFixed(2)}</p>
                                <p className="text-xs text-text-muted mt-0.5">Initial: ${selectedAccount.initial_balance.toFixed(2)}</p>
                            </div>
                            <div className="card">
                                <div className="flex items-center gap-2 mb-1">
                                    <TrendingUp size={14} className="text-accent-green" />
                                    <p className="text-xs text-text-muted uppercase tracking-wider">Total PnL</p>
                                </div>
                                <p className={`text-xl font-bold ${pnlColor(stats?.total_pnl)}`}>
                                    {stats?.total_pnl !== undefined ? `${stats.total_pnl >= 0 ? '+' : ''}$${stats.total_pnl.toFixed(4)}` : '—'}
                                </p>
                                <p className="text-xs text-text-muted mt-0.5">ROI: {stats?.roi.toFixed(2) ?? '—'}%</p>
                            </div>
                            <div className="card">
                                <div className="flex items-center gap-2 mb-1">
                                    <TrendingDown size={14} className="text-accent-yellow" />
                                    <p className="text-xs text-text-muted uppercase tracking-wider">Win Rate</p>
                                </div>
                                <p className={`text-xl font-bold ${(stats?.win_rate ?? 0) >= 50 ? 'text-accent-green' : 'text-accent-red'}`}>
                                    {stats?.win_rate.toFixed(1) ?? '—'}%
                                </p>
                                <p className="text-xs text-text-muted mt-0.5">{stats?.winning_trades ?? 0}W / {stats?.losing_trades ?? 0}L</p>
                            </div>
                            <div className="card">
                                <p className="text-xs text-text-muted uppercase tracking-wider mb-1">Open Positions</p>
                                <p className="text-xl font-bold text-accent-yellow">{positions.length}</p>
                                <p className="text-xs text-text-muted mt-0.5">{stats?.total_trades ?? 0} total trades</p>
                            </div>
                        </div>
                    )}

                    <div className="card">
                        <h2 className="text-sm font-semibold text-text-primary mb-4">PnL — 30 Days</h2>
                        <PnlChart data={pnlData} height={200} />
                    </div>

                    <div className="card">
                        <h2 className="text-sm font-semibold text-text-primary mb-4">Open Positions</h2>
                        {loading ? (
                            <p className="text-text-muted text-sm text-center py-8">Loading...</p>
                        ) : positions.length === 0 ? (
                            <p className="text-text-muted text-sm text-center py-8">No open positions</p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-border text-left">
                                            <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Market</th>
                                            <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Side</th>
                                            <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Entry Price</th>
                                            <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Size $</th>
                                            <th className="pb-2 text-xs text-text-muted font-medium uppercase tracking-wider">Opened</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {positions.map(p => (
                                            <tr key={p.id} className="border-b border-border/50">
                                                <td className="py-2.5 pr-4">
                                                    <p className="text-text-primary font-medium truncate max-w-[200px]">
                                                        {p.market || p.asset?.substring(0, 16) + '...'}
                                                    </p>
                                                    <p className="text-xs text-text-muted">{p.outcome}</p>
                                                </td>
                                                <td className="py-2.5 pr-4">
                                                    <span className={p.side === 'BUY' ? 'text-accent-green font-medium' : 'text-accent-red font-medium'}>{p.side}</span>
                                                </td>
                                                <td className="py-2.5 pr-4 text-text-secondary">{p.price.toFixed(4)}</td>
                                                <td className="py-2.5 pr-4 text-text-secondary">${p.notional_value.toFixed(2)}</td>
                                                <td className="py-2.5 text-text-muted text-xs">
                                                    {new Date(p.entry_time).toLocaleDateString()} {new Date(p.entry_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
