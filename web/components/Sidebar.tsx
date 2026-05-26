'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LayoutDashboard, Users, ArrowLeftRight, Sliders, FlaskConical, Activity, Wifi, WifiOff, Database, Globe, Settings } from 'lucide-react';
import { useWebSocket } from '../lib/websocket';
import { api } from '../lib/api';

const NAV = [
    { href: '/',          label: 'Overview',       icon: LayoutDashboard },
    { href: '/accounts',  label: 'Accounts',        icon: Users },
    { href: '/trades',    label: 'Trades',          icon: ArrowLeftRight },
    { href: '/strategy',  label: 'Strategy',        icon: Sliders },
    { href: '/paper',     label: 'Paper Trading',   icon: FlaskConical },
    { href: '/settings',  label: 'Bot Settings',    icon: Settings },
];

type ConnStatus = { ok: boolean; error: string | null; latency_ms?: number | null } | null;

function StatusDot({ status, label, icon: Icon, detail }: {
    status: ConnStatus; label: string; icon: React.ElementType; detail?: string | null;
}) {
    const [showTip, setShowTip] = useState(false);
    const color = status === null ? 'text-text-muted' : status.ok ? 'text-accent-green' : 'text-accent-red';
    const dot = status === null ? 'bg-text-muted' : status.ok ? 'bg-accent-green' : 'bg-accent-red';
    const labelTxt = status === null ? 'Checking…' : status.ok ? 'OK' : 'Error';
    return (
        <div className="relative" onMouseEnter={() => setShowTip(true)} onMouseLeave={() => setShowTip(false)}>
            <div className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs ${color} cursor-default`}>
                <Icon size={12} />
                <span className="flex-1">{label}</span>
                <span className="flex items-center gap-1">
                    <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
                    {labelTxt}
                    {status?.ok && status.latency_ms != null && (
                        <span className="text-text-muted ml-1">{status.latency_ms}ms</span>
                    )}
                </span>
            </div>
            {showTip && !status?.ok && detail && (
                <div className="absolute left-0 bottom-full mb-1 z-50 w-52 bg-bg-card border border-accent-red/40 rounded-md p-2 shadow-lg">
                    <p className="text-xs text-accent-red font-mono break-all">{detail}</p>
                </div>
            )}
        </div>
    );
}

export default function Sidebar() {
    const pathname = usePathname();
    const { connected, events } = useWebSocket();
    const lastEvent = events[0];
    const [dbStatus, setDbStatus] = useState<ConnStatus>(null);
    const [apiStatus, setApiStatus] = useState<ConnStatus>(null);

    useEffect(() => {
        const check = async () => {
            try {
                const h = await api.health.detailed();
                setDbStatus(h.database);
                setApiStatus(h.polymarket_api);
            } catch {
                setDbStatus({ ok: false, error: 'Backend offline' });
                setApiStatus({ ok: false, error: 'Backend offline' });
            }
        };
        void check();
        const id = setInterval(() => void check(), 30_000);
        return () => clearInterval(id);
    }, []);

    return (
        <aside className="fixed top-0 left-0 h-screen w-56 bg-bg-secondary border-r border-border flex flex-col z-40">
            <div className="p-4 border-b border-border">
                <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-accent-blue/20 flex items-center justify-center">
                        <Activity size={14} className="text-accent-blue" />
                    </div>
                    <div>
                        <p className="text-sm font-semibold text-text-primary leading-tight">Polymarket</p>
                        <p className="text-xs text-text-muted leading-tight">Copy Trading v2</p>
                    </div>
                </div>
            </div>

            <nav className="flex-1 p-3 space-y-0.5">
                {NAV.map(({ href, label, icon: Icon }) => {
                    const active = pathname === href || (href !== '/' && pathname.startsWith(href));
                    return (
                        <Link
                            key={href}
                            href={href}
                            className={`flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                                active
                                    ? 'bg-accent-blue/15 text-accent-blue'
                                    : 'text-text-secondary hover:text-text-primary hover:bg-bg-hover'
                            }`}
                        >
                            <Icon size={16} />
                            {label}
                        </Link>
                    );
                })}
            </nav>

            <div className="p-3 border-t border-border space-y-1">
                <p className="px-3 pt-1 pb-0.5 text-xs font-semibold text-text-muted uppercase tracking-wider">Connections</p>
                <StatusDot status={dbStatus} label="Database" icon={Database} detail={dbStatus?.error} />
                <StatusDot status={apiStatus} label="Polymarket API" icon={Globe} detail={apiStatus?.error} />
                <div className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs ${connected ? 'text-accent-green' : 'text-accent-red'}`}>
                    {connected ? <Wifi size={12} /> : <WifiOff size={12} />}
                    <span className="flex-1">WebSocket</span>
                    <span className="flex items-center gap-1">
                        <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-accent-green' : 'bg-accent-red'}`} />
                        {connected ? 'Live' : 'Offline'}
                    </span>
                </div>
                {lastEvent && lastEvent.type !== 'CONNECTED' && (
                    <div className="px-3 py-1.5 mt-1 rounded-md bg-bg-card border border-border">
                        <p className="text-xs text-text-muted truncate">{lastEvent.type.replace(/_/g, ' ')}</p>
                        <p className="text-xs text-text-secondary truncate">
                            {typeof lastEvent.data.market === 'string' ? lastEvent.data.market : new Date(lastEvent.timestamp).toLocaleTimeString()}
                        </p>
                    </div>
                )}
            </div>
        </aside>
    );
}
