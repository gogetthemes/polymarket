'use client';

interface AggregateStats {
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

interface AggregateStatsProps {
    stats: AggregateStats | null;
}

export default function AggregateStats({ stats }: AggregateStatsProps) {
    if (!stats) {
        return (
            <div className="card">
                <h2 className="text-sm font-semibold text-text-primary mb-4">All Accounts Aggregate</h2>
                <p className="text-center py-8 text-text-muted text-sm">No aggregate data</p>
            </div>
        );
    }

    const pnlClass = stats.total_pnl >= 0 ? 'text-accent-green' : 'text-accent-red';
    const roiClass = stats.roi >= 0 ? 'text-accent-green' : 'text-accent-red';
    const winRateClass = stats.win_rate >= 50 ? 'text-accent-green' : 'text-accent-red';

    return (
        <div className="card">
            <h2 className="text-sm font-semibold text-text-primary mb-4">All Accounts Aggregate</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="text-center">
                    <p className="text-2xl font-bold text-text-primary">{stats.total_accounts}</p>
                    <p className="text-xs text-text-muted mt-1">Accounts</p>
                    <p className="text-xs text-accent-blue mt-0.5">{stats.active_accounts} active</p>
                </div>
                <div className="text-center">
                    <p className="text-2xl font-bold text-text-primary">${stats.total_balance.toFixed(2)}</p>
                    <p className="text-xs text-text-muted mt-1">Balance</p>
                    <p className={`text-xs mt-0.5 ${pnlClass}`}>
                        {stats.total_pnl >= 0 ? '+' : ''}${stats.total_pnl.toFixed(2)} PnL
                    </p>
                </div>
                <div className="text-center">
                    <p className="text-2xl font-bold text-text-primary">{stats.total_trades}</p>
                    <p className="text-xs text-text-muted mt-1">Trades</p>
                    <p className="text-xs text-text-muted mt-0.5">${stats.total_volume.toFixed(2)} vol</p>
                </div>
                <div className="text-center">
                    <p className={`text-2xl font-bold ${roiClass}`}>{stats.roi.toFixed(1)}%</p>
                    <p className="text-xs text-text-muted mt-1">ROI</p>
                    <p className={`text-xs mt-0.5 ${winRateClass}`}>
                        {stats.win_rate.toFixed(1)}% win rate
                    </p>
                </div>
            </div>
            <div className="mt-4 pt-4 border-t border-border/50 grid grid-cols-5 gap-4 text-center">
                <div>
                    <p className="text-lg font-bold text-accent-yellow">{stats.open_trades}</p>
                    <p className="text-xs text-text-muted">Open</p>
                </div>
                <div>
                    <p className="text-lg font-bold text-text-primary">{stats.closed_trades ?? 0}</p>
                    <p className="text-xs text-text-muted">Closed</p>
                </div>
                <div>
                    <p className="text-lg font-bold text-accent-green">{stats.win_trades}</p>
                    <p className="text-xs text-text-muted">Wins</p>
                </div>
                <div>
                    <p className="text-lg font-bold text-accent-red">{stats.loss_trades}</p>
                    <p className="text-xs text-text-muted">Losses</p>
                </div>
                <div>
                    <p className="text-lg font-bold text-accent-orange">{stats.draw_trades}</p>
                    <p className="text-xs text-text-muted">Draws</p>
                </div>
            </div>
        </div>
    );
}
