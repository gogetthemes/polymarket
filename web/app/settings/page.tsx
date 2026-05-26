'use client';
import { useEffect, useState, useCallback } from 'react';
import { Save, RefreshCw, AlertTriangle, CheckCircle, Info, Trash2 } from 'lucide-react';

interface ClearPreview {
    mode: 'paper' | 'real';
    accounts_count: number;
    trades_count: number;
    pending_count: number;
    pnl_count: number;
}

interface SettingsData {
    settings: Record<string, string>;
    env_path: string;
}

const FIELDS: Array<{
    key: string;
    label: string;
    description: string;
    type: 'text' | 'number' | 'boolean' | 'select';
    options?: string[];
    unit?: string;
}> = [
    {
        key: 'DRY_RUN',
        label: 'Dry Run Mode',
        description: 'When true — no real orders placed, only dashboard recording.',
        type: 'boolean',
    },
    {
        key: 'RISK_MANAGER_ENABLED',
        label: 'Risk Manager (early exit)',
        description: 'OFF = close only when target wallet sells (like paper). ON = bot may sell earlier by price.',
        type: 'boolean',
    },
    {
        key: 'POLL_INTERVAL_MS',
        label: 'Poll Interval',
        description: 'How often to fetch new trades from target wallet (ms). Default 5000. Use 4000–8000 for fast copy; 30000 = slow.',
        type: 'number',
        unit: 'ms',
    },
    {
        key: 'WALLET_FETCH_DELAY_MS',
        label: 'Wallet Fetch Delay',
        description: 'Delay between each wallet API request to avoid rate limiting (ms). Default 800.',
        type: 'number',
        unit: 'ms',
    },
    {
        key: 'BUY_THRESHOLD',
        label: 'Buy Threshold',
        description: 'Only copy BUY when target trade token price is above this (0.0–1.0). Default 0.5.',
        type: 'number',
        unit: '0–1',
    },
    {
        key: 'SELL_PRICE',
        label: 'Auto-Sell Price',
        description: 'Only if Risk Manager ON: sell when price drops below this. Ignored when risk manager OFF.',
        type: 'number',
        unit: '0–1',
    },
    {
        key: 'PROFIT_SELL_THRESHOLD',
        label: 'Profit Sell Threshold',
        description: 'Only if Risk Manager ON: take profit at this price. Ignored when risk manager OFF.',
        type: 'number',
        unit: '0–1',
    },
    {
        key: 'BUY_SLIPPAGE_BPS',
        label: 'Buy Slippage',
        description: 'Pay up to this many basis points above trade price to improve fill. 100 = 1%. Default 200.',
        type: 'number',
        unit: 'bps',
    },
    {
        key: 'SELL_SLIPPAGE_BPS',
        label: 'Sell Slippage',
        description: 'Accept this many basis points below mid price on sell. 100 = 1%. Default 100.',
        type: 'number',
        unit: 'bps',
    },
    {
        key: 'TICK_SIZE',
        label: 'Tick Size',
        description: 'Price tick size for order placement.',
        type: 'select',
        options: ['0.1', '0.01', '0.001', '0.0001'],
    },
    {
        key: 'ORDER_SIZE_IN_TOKENS',
        label: 'Order Size in Tokens',
        description: 'When true: config.json amounts = share counts. When false: amounts = fixed pUSD.',
        type: 'boolean',
    },
    {
        key: 'NEG_RISK',
        label: 'Negative Risk Exchange',
        description: 'Use negative-risk exchange (Polymarket specific). Usually false.',
        type: 'boolean',
    },
];

export default function SettingsPage() {
    const [data, setData] = useState<SettingsData | null>(null);
    const [form, setForm] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [paperPreview, setPaperPreview] = useState<ClearPreview | null>(null);
    const [livePreview, setLivePreview] = useState<ClearPreview | null>(null);
    const [clearing, setClearing] = useState<'paper' | 'real' | null>(null);
    const [clearMessage, setClearMessage] = useState<string | null>(null);

    const loadClearPreviews = useCallback(async () => {
        try {
            const [paperRes, liveRes] = await Promise.all([
                fetch('/api/settings/clear-database/preview?mode=paper'),
                fetch('/api/settings/clear-database/preview?mode=real'),
            ]);
            if (paperRes.ok) setPaperPreview(await paperRes.json() as ClearPreview);
            if (liveRes.ok) setLivePreview(await liveRes.json() as ClearPreview);
        } catch {
            /* ignore */
        }
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/settings');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const d = await res.json() as SettingsData;
            setData(d);
            setForm(d.settings);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to load settings');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
        void loadClearPreviews();
    }, [load, loadClearPreviews]);

    async function handleClearDatabase(mode: 'paper' | 'real') {
        const expected = mode === 'paper' ? 'CLEAR PAPER' : 'CLEAR LIVE';
        const label = mode === 'paper' ? 'Paper' : 'Live (real)';
        const preview = mode === 'paper' ? paperPreview : livePreview;
        const summary = preview
            ? `${preview.trades_count} сделок, ${preview.pending_count} в очереди, ${preview.pnl_count} записей PnL у ${preview.accounts_count} аккаунт(ов)`
            : 'все данные этого режима';

        const typed = window.prompt(
            `Очистить базу для ${label}?\n\nБудет удалено: ${summary}.\nАккаунты и стратегии останутся, балансы сбросятся к начальным.\n\nВведите: ${expected}`
        );
        if (typed !== expected) {
            if (typed !== null) setError(`Отменено или неверное подтверждение. Нужно ввести: ${expected}`);
            return;
        }

        setClearing(mode);
        setError(null);
        setClearMessage(null);
        try {
            const res = await fetch('/api/settings/clear-database', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode, confirm: expected }),
            });
            const body = await res.json().catch(() => ({})) as { error?: string; trades_count?: number; accounts_reset?: number };
            if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
            setClearMessage(
                `${label}: удалено ${body.trades_count ?? 0} сделок, балансы сброшены (${body.accounts_reset ?? 0} акк.)`
            );
            await loadClearPreviews();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Clear failed');
        } finally {
            setClearing(null);
        }
    }

    async function handleSave(e: React.FormEvent) {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
            const res = await fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ error: 'Unknown error' })) as { error?: string };
                throw new Error(err.error ?? `HTTP ${res.status}`);
            }
            setSaved(true);
            setTimeout(() => setSaved(false), 3000);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to save');
        } finally {
            setSaving(false);
        }
    }

    function set(key: string, value: string) {
        setForm(f => ({ ...f, [key]: value }));
    }

    const envLabel = data?.env_path?.split(/[\\/]/).pop() ?? 'env file';
    const dashboardPort = data?.settings?.DASHBOARD_PORT || 'current port';

    return (
        <div className="space-y-5 max-w-2xl">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-xl font-bold text-text-primary">Bot Settings</h1>
                    <p className="text-sm text-text-muted mt-0.5">Saved to <code className="text-accent-green">{envLabel}</code> - restart copytrade to apply.</p>
                </div>
                <button className="btn-ghost flex items-center gap-2" onClick={() => { void load(); }}>
                    <RefreshCw size={14} /> Reload
                </button>
            </div>

            <div className="card border-accent-blue/30 bg-blue-950/10 flex gap-3 items-start">
                <Info size={16} className="text-accent-blue shrink-0 mt-0.5" />
                <p className="text-xs text-text-muted">
                    Changes are written to <code>{envLabel}</code>. You must <strong className="text-text-primary">restart copytrade</strong> for them to take effect.
                    Dashboard API ({dashboardPort}) picks up some values immediately.
                </p>
            </div>

            {error && (
                <div className="card border-accent-red/40 bg-red-950/10 flex gap-3 items-start">
                    <AlertTriangle size={16} className="text-accent-red shrink-0 mt-0.5" />
                    <p className="text-xs text-accent-red">{error}</p>
                </div>
            )}

            {loading ? (
                <div className="text-center py-16 text-text-muted">Loading…</div>
            ) : (
                <form onSubmit={(e) => { void handleSave(e); }} className="space-y-3">
                    {FIELDS.map(field => (
                        <div key={field.key} className="card space-y-1.5">
                            <div className="flex items-center justify-between">
                                <label className="text-sm font-medium text-text-primary">{field.label}</label>
                                <code className="text-xs text-text-muted">{field.key}</code>
                            </div>
                            <p className="text-xs text-text-muted">{field.description}</p>

                            {field.type === 'boolean' ? (
                                <div className="flex items-center gap-3 mt-1">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="radio"
                                            name={field.key}
                                            value="true"
                                            checked={form[field.key] === 'true'}
                                            onChange={() => set(field.key, 'true')}
                                            className="accent-accent-blue"
                                        />
                                        <span className="text-sm text-text-secondary">true</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="radio"
                                            name={field.key}
                                            value="false"
                                            checked={form[field.key] === 'false'}
                                            onChange={() => set(field.key, 'false')}
                                            className="accent-accent-blue"
                                        />
                                        <span className="text-sm text-text-secondary">false</span>
                                    </label>
                                    {form[field.key] === '' && (
                                        <span className="text-xs text-text-muted italic">(not set — default applies)</span>
                                    )}
                                </div>
                            ) : field.type === 'select' ? (
                                <select
                                    className="input mt-1"
                                    value={form[field.key] ?? ''}
                                    onChange={e => set(field.key, e.target.value)}
                                >
                                    <option value="">(default)</option>
                                    {field.options?.map(o => (
                                        <option key={o} value={o}>{o}</option>
                                    ))}
                                </select>
                            ) : (
                                <div className="flex items-center gap-2 mt-1">
                                    <input
                                        className="input flex-1"
                                        type="text"
                                        inputMode="decimal"
                                        value={form[field.key] ?? ''}
                                        onChange={e => set(field.key, e.target.value)}
                                        placeholder="(use default)"
                                    />
                                    {field.unit && (
                                        <span className="text-xs text-text-muted shrink-0">{field.unit}</span>
                                    )}
                                </div>
                            )}
                        </div>
                    ))}

                    <div className="flex items-center gap-3 pt-2">
                        <button type="submit" className="btn-primary flex items-center gap-2" disabled={saving}>
                            <Save size={14} />
                            {saving ? 'Saving…' : `Save to ${envLabel}`}
                        </button>
                        {saved && (
                            <div className="flex items-center gap-2 text-accent-green text-sm">
                                <CheckCircle size={14} />
                                Saved — restart copytrade to apply
                            </div>
                        )}
                    </div>

                    {data?.env_path && (
                        <p className="text-xs text-text-muted font-mono break-all pt-1">
                            {data.env_path}
                        </p>
                    )}
                </form>
            )}

            <div className="card border-border space-y-4">
                <div>
                    <h2 className="text-sm font-semibold text-text-primary">Очистка базы дашборда</h2>
                    <p className="text-xs text-text-muted mt-1">
                        Удаляет сделки, очередь pending и историю PnL для всех аккаунтов выбранного режима.
                        Аккаунты и стратегии не удаляются; баланс каждого аккаунта возвращается к начальному.
                    </p>
                </div>

                {clearMessage && (
                    <div className="flex items-center gap-2 text-accent-green text-xs">
                        <CheckCircle size={14} />
                        {clearMessage}
                    </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-border/60 p-3 bg-bg-secondary/40 space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-text-primary">Paper</span>
                            <span className="badge-blue text-[10px]">тест</span>
                        </div>
                        {paperPreview && (
                            <p className="text-xs text-text-muted">
                                {paperPreview.accounts_count} акк. · {paperPreview.trades_count} сделок ·{' '}
                                {paperPreview.pending_count} pending
                            </p>
                        )}
                        <button
                            type="button"
                            className="btn-ghost w-full flex items-center justify-center gap-2 text-xs border border-accent-blue/40 text-accent-blue hover:bg-accent-blue/10"
                            disabled={clearing !== null}
                            onClick={() => { void handleClearDatabase('paper'); }}
                        >
                            <Trash2 size={13} />
                            {clearing === 'paper' ? 'Очистка…' : 'Очистить Paper'}
                        </button>
                    </div>

                    <div className="rounded-lg border border-accent-red/30 p-3 bg-red-950/10 space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-text-primary">Live (real)</span>
                            <span className="badge-gray text-[10px] text-accent-red border border-accent-red/40">осторожно</span>
                        </div>
                        {livePreview && (
                            <p className="text-xs text-text-muted">
                                {livePreview.accounts_count} акк. · {livePreview.trades_count} сделок ·{' '}
                                {livePreview.pending_count} pending
                            </p>
                        )}
                        <button
                            type="button"
                            className="btn-ghost w-full flex items-center justify-center gap-2 text-xs border border-accent-red/50 text-accent-red hover:bg-red-950/30"
                            disabled={clearing !== null}
                            onClick={() => { void handleClearDatabase('real'); }}
                        >
                            <Trash2 size={13} />
                            {clearing === 'real' ? 'Очистка…' : 'Очистить Live'}
                        </button>
                    </div>
                </div>

                <button type="button" className="text-xs text-text-muted hover:text-text-primary underline"
                    onClick={() => { void loadClearPreviews(); }}>
                    Обновить счётчики
                </button>
            </div>

            <div className="card border-border space-y-2">
                <h2 className="text-sm font-semibold text-text-primary">Диагностика OPEN / WIN / LOSS</h2>
                <p className="text-xs text-text-muted">
                    Проверяет, зависли ли OPEN из-за бага resolver или рынок ещё не закрыт в Gamma.
                </p>
                <button type="button" className="btn-ghost text-xs border border-border"
                    onClick={() => {
                        void fetch('/api/diagnostic/open-trades-analysis')
                            .then(r => r.json())
                            .then((d: { explanation?: string; open_total?: number; likely_stuck_open?: number }) => {
                                alert(
                                    `${d.explanation ?? 'OK'}\n\nOPEN: ${d.open_total ?? '?'}\n` +
                                    `Уже resolved в Gamma, но OPEN в БД: ${d.likely_stuck_open ?? '?'}`
                                );
                            })
                            .catch(e => alert(e instanceof Error ? e.message : 'Failed'));
                    }}>
                    Запустить анализ OPEN
                </button>
            </div>
        </div>
    );
}
