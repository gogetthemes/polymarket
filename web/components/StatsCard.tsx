import type { LucideIcon } from 'lucide-react';

interface StatsCardProps {
    title: string;
    value: string | number;
    sub?: string;
    icon: LucideIcon;
    color?: 'blue' | 'green' | 'red' | 'yellow' | 'purple' | 'default';
    trend?: number;
}

const colorMap = {
    blue:    { bg: 'bg-blue-900/20',   icon: 'text-accent-blue',   border: 'border-blue-800/30' },
    green:   { bg: 'bg-green-900/20',  icon: 'text-accent-green',  border: 'border-green-800/30' },
    red:     { bg: 'bg-red-900/20',    icon: 'text-accent-red',    border: 'border-red-800/30' },
    yellow:  { bg: 'bg-yellow-900/20', icon: 'text-accent-yellow', border: 'border-yellow-800/30' },
    purple:  { bg: 'bg-purple-900/20', icon: 'text-accent-purple', border: 'border-purple-800/30' },
    default: { bg: 'bg-bg-hover',      icon: 'text-text-secondary', border: 'border-border' },
};

export default function StatsCard({ title, value, sub, icon: Icon, color = 'default', trend }: StatsCardProps) {
    const c = colorMap[color];
    return (
        <div className={`card flex items-start justify-between gap-3`}>
            <div className="flex-1 min-w-0">
                <p className="text-xs text-text-muted uppercase tracking-wider mb-1">{title}</p>
                <p className="text-2xl font-bold text-text-primary leading-tight truncate">{value}</p>
                {sub && <p className="text-xs text-text-secondary mt-0.5">{sub}</p>}
                {trend !== undefined && (
                    <p className={`text-xs mt-1 font-medium ${trend >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                        {trend >= 0 ? '▲' : '▼'} {Math.abs(trend).toFixed(2)}% vs yesterday
                    </p>
                )}
            </div>
            <div className={`p-2.5 rounded-lg ${c.bg} border ${c.border} flex-shrink-0`}>
                <Icon size={18} className={c.icon} />
            </div>
        </div>
    );
}
