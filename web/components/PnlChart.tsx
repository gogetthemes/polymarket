'use client';
import {
    ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts';
import type { DailyPnl } from '../lib/types';

interface PnlChartProps {
    data: DailyPnl[];
    height?: number;
    showGrid?: boolean;
}

const CustomTooltip = ({ active, payload, label }: { active?: boolean; payload?: Array<{ value: number }>; label?: string }) => {
    if (!active || !payload?.length) return null;
    const val = payload[0].value;
    return (
        <div className="bg-bg-card border border-border rounded-lg p-3 text-xs shadow-xl">
            <p className="text-text-muted mb-1">{label}</p>
            <p className={`font-bold text-sm ${val >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                {val >= 0 ? '+' : ''}${val.toFixed(4)}
            </p>
        </div>
    );
};

export default function PnlChart({ data, height = 200, showGrid = true }: PnlChartProps) {
    const hasData = data.length > 0;
    const totalPnl = data.reduce((s, d) => s + d.total_pnl, 0);
    const color = totalPnl >= 0 ? '#3fb950' : '#f85149';

    if (!hasData) {
        return (
            <div className="flex items-center justify-center text-text-muted text-sm" style={{ height }}>
                No PnL data yet
            </div>
        );
    }

    const formatted = data.map(d => ({
        date: d.date.length > 7 ? d.date.slice(5) : d.date,
        pnl: Math.round(d.total_pnl * 10000) / 10000,
    }));

    return (
        <ResponsiveContainer width="100%" height={height}>
            <AreaChart data={formatted} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                <defs>
                    <linearGradient id="pnlGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={color} stopOpacity={0.3} />
                        <stop offset="95%" stopColor={color} stopOpacity={0.02} />
                    </linearGradient>
                </defs>
                {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="#30363d" vertical={false} />}
                <XAxis dataKey="date" tick={{ fill: '#6e7681', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                    tick={{ fill: '#6e7681', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `$${v.toFixed(2)}`}
                    width={60}
                />
                <Tooltip content={<CustomTooltip />} />
                <ReferenceLine y={0} stroke="#30363d" strokeDasharray="4 4" />
                <Area
                    type="monotone"
                    dataKey="pnl"
                    stroke={color}
                    strokeWidth={2}
                    fill="url(#pnlGrad)"
                    dot={false}
                    activeDot={{ r: 4, fill: color, strokeWidth: 0 }}
                />
            </AreaChart>
        </ResponsiveContainer>
    );
}
