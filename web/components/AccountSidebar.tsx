'use client';
import Link from 'next/link';
import type { AccountDashboardCard } from '../lib/types';

function formatUptime(seconds: number | null): string {
    if (seconds == null || seconds < 0) return '—';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
}

interface AccountSidebarProps {
    accounts: AccountDashboardCard[];
    loading?: boolean;
}

export default function AccountSidebar({ accounts, loading }: AccountSidebarProps) {
    if (loading) {
        return (
            <div className="card sticky top-6">
                <h2 className="text-sm font-semibold text-text-primary mb-3">Accounts</h2>
                <p className="text-xs text-text-muted py-8 text-center">Loading...</p>
            </div>
        );
    }

    if (accounts.length === 0) {
        return (
            <div className="card sticky top-6">
                <h2 className="text-sm font-semibold text-text-primary mb-3">Accounts</h2>
                <p className="text-xs text-text-muted py-6 text-center">
                    No accounts. <Link href="/accounts" className="text-accent-blue hover:underline">Create one</Link>
                </p>
            </div>
        );
    }

    return (
        <div className="card sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto">
            <h2 className="text-sm font-semibold text-text-primary mb-3">Accounts</h2>
            <div className="space-y-3">
                {accounts.map(acc => {
                    const pnlClass = acc.total_pnl >= 0 ? 'text-accent-green' : 'text-accent-red';
                    return (
                        <Link
                            key={acc.id}
                            href={`/accounts/${acc.id}`}
                            className="block p-3 rounded-lg border border-border/60 hover:border-accent-blue/40 hover:bg-bg-hover/50 transition-colors"
                        >
                            <div className="flex items-center justify-between gap-2 mb-1">
                                <span className="font-medium text-sm text-text-primary truncate">{acc.name}</span>
                                <span className={acc.mode === 'real' ? 'badge-green text-[10px]' : 'badge-blue text-[10px]'}>
                                    {acc.mode.toUpperCase()}
                                </span>
                            </div>
                            <p className="text-[10px] text-text-muted truncate mb-2" title={acc.strategy_name}>
                                {acc.strategy_name}
                            </p>
                            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                                <span className="text-text-muted">Balance</span>
                                <span className="text-right font-medium">${acc.balance.toFixed(2)}</span>
                                <span className="text-text-muted">PnL</span>
                                <span className={`text-right font-medium ${pnlClass}`}>
                                    {acc.total_pnl >= 0 ? '+' : ''}${acc.total_pnl.toFixed(2)}
                                </span>
                                <span className="text-text-muted">Win rate</span>
                                <span className="text-right">{acc.win_rate.toFixed(1)}%</span>
                                <span className="text-text-muted">Open</span>
                                <span className="text-right text-accent-yellow">{acc.open_trades}</span>
                                <span className="text-text-muted">W / L</span>
                                <span className="text-right">
                                    <span className="text-accent-green">{acc.win_trades}</span>
                                    {' / '}
                                    <span className="text-accent-red">{acc.loss_trades}</span>
                                </span>
                                {acc.avg_entry_coefficient != null && (
                                    <>
                                        <span className="text-text-muted">Avg coef</span>
                                        <span className="text-right">{acc.avg_entry_coefficient.toFixed(2)}</span>
                                    </>
                                )}
                                <span className="text-text-muted">Bot</span>
                                <span className={`text-right ${acc.bot_active ? 'text-accent-green' : 'text-text-muted'}`}>
                                    {acc.bot_active ? formatUptime(acc.bot_uptime_seconds) : 'off'}
                                </span>
                            </div>
                        </Link>
                    );
                })}
            </div>
        </div>
    );
}
