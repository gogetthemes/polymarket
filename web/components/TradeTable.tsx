'use client';
import { ExternalLink } from 'lucide-react';
import { useState, useEffect } from 'react';
import type { Trade } from '../lib/types';

interface TradeTableProps {
    trades: Trade[];
    compact?: boolean;
}

function pnlClass(pnl?: number) {
    if (pnl === undefined || pnl === null) return 'text-text-muted';
    if (pnl > 0) return 'pnl-positive';
    if (pnl < 0) return 'pnl-negative';
    return 'text-text-muted';
}

function statusBadge(status: Trade['status']) {
    const map: Record<string, string> = {
        RECEIVED: 'badge-gray',
        EXECUTED: 'badge-blue',
        OPEN: 'badge-yellow',
        CLOSED: 'badge-gray',
        WIN: 'badge-green',
        LOSS: 'badge-red',
        DRAW: 'badge-orange',
    };
    const label = status || 'UNKNOWN';
    return <span className={map[label] ?? 'badge-gray'}>{label}</span>;
}

function modeBadge(mode: Trade['mode']) {
    return mode === 'real'
        ? <span className="badge-green">REAL</span>
        : <span className="badge-blue">PAPER</span>;
}

function Countdown({ endDate }: { endDate?: string }) {
    const [timeLeft, setTimeLeft] = useState<string>('');

    useEffect(() => {
        if (!endDate) return;

        const update = () => {
            const end = new Date(endDate).getTime();
            const now = Date.now();
            const diff = end - now;

            if (diff <= 0) {
                setTimeLeft('Ended');
                return;
            }

            const days = Math.floor(diff / (1000 * 60 * 60 * 24));
            const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
            const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

            if (days > 0) setTimeLeft(`${days}d ${hours}h`);
            else if (hours > 0) setTimeLeft(`${hours}h ${minutes}m`);
            else setTimeLeft(`${minutes}m`);
        };

        update();
        const interval = setInterval(update, 60000);
        return () => clearInterval(interval);
    }, [endDate]);

    if (!endDate) return null;
    return <span className="text-xs text-accent-blue">{timeLeft}</span>;
}

export default function TradeTable({ trades, compact = false }: TradeTableProps) {
    if (trades.length === 0) {
        return (
            <div className="text-center py-12 text-text-muted text-sm">
                No trades found
            </div>
        );
    }

    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead>
                    <tr className="border-b border-border text-left">
                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Market</th>
                        {!compact && <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Side</th>}
                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Price</th>
                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Coef</th>
                        {!compact && <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Phase</th>}
                        {!compact && <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Total</th>}
                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Size $</th>
                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">PnL</th>
                        <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Status</th>
                        {!compact && <th className="pb-2 pr-4 text-xs text-text-muted font-medium uppercase tracking-wider">Mode</th>}
                        <th className="pb-2 text-xs text-text-muted font-medium uppercase tracking-wider">Time</th>
                    </tr>
                </thead>
                <tbody>
                    {trades.map((trade) => {
                        const wallet = trade.source_wallet ?? '';
                        const walletShort = wallet.length >= 10
                            ? `${wallet.slice(0, 8)}...`
                            : wallet || '—';
                        const price = Number(trade.price);
                        const coef = trade.entry_coefficient ?? (price > 0 ? 1 / price : 0);
                        const notional = Number(trade.notional_value);
                        return (
                        <tr key={trade.id} className="border-b border-border/50 table-row-hover">
                            <td className="py-2.5 pr-4">
                                <p className="text-text-primary font-medium truncate max-w-[200px]">
                                    {trade.market || (trade.asset ? `${trade.asset.substring(0, 16)}...` : '—')}
                                </p>
                                {!compact && (
                                    <p className="text-xs text-text-muted truncate max-w-[200px]">
                                        {trade.outcome || '—'} · {walletShort}
                                    </p>
                                )}
                            </td>
                            {!compact && (
                                <td className="py-2.5 pr-4">
                                    <span className={trade.side === 'BUY' ? 'text-accent-green font-medium' : 'text-accent-red font-medium'}>
                                        {trade.side}
                                    </span>
                                </td>
                            )}
                            <td className="py-2.5 pr-4 text-text-secondary">{Number.isFinite(price) ? price.toFixed(3) : '—'}</td>
                            <td className="py-2.5 pr-4 text-text-secondary" title={`Implied prob ${(price * 100).toFixed(1)}%`}>
                                {coef > 0 ? coef.toFixed(2) : '—'}
                            </td>
                            {!compact && (
                                <td className="py-2.5 pr-4 text-text-secondary text-xs uppercase">
                                    {trade.match_phase ?? '—'}
                                </td>
                            )}
                            {!compact && (
                                <td className="py-2.5 pr-4 text-text-secondary text-xs">
                                    {trade.total_side
                                        ? `${trade.total_side}${trade.total_line != null ? ` ${trade.total_line}` : ''}`
                                        : '—'}
                                </td>
                            )}
                            <td className="py-2.5 pr-4 text-text-secondary">{Number.isFinite(notional) ? `$${notional.toFixed(2)}` : '—'}</td>
                            <td className={`py-2.5 pr-4 font-medium ${pnlClass(trade.realized_pnl)}`}>
                                {trade.realized_pnl !== undefined && trade.realized_pnl !== null
                                    ? `${trade.realized_pnl >= 0 ? '+' : ''}$${trade.realized_pnl.toFixed(4)}`
                                    : '—'}
                            </td>
                            <td className="py-2.5 pr-4">{statusBadge(trade.status)}</td>
                            {!compact && <td className="py-2.5 pr-4">{modeBadge(trade.mode)}</td>}
                            <td className="py-2.5 text-text-muted text-xs">
                                <div className="flex flex-col">
                                    <span>{new Date(trade.entry_time).toLocaleDateString()} {new Date(trade.entry_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                    {trade.status === 'OPEN' && <Countdown endDate={trade.end_date} />}
                                </div>
                            </td>
                        </tr>
                    );})}
                </tbody>
            </table>
        </div>
    );
}
