'use client';
import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Pause, Play, RotateCcw, AlertTriangle, Clock, Save } from 'lucide-react';
import PnlChart from '../../../components/PnlChart';
import TradeTable from '../../../components/TradeTable';
import StatsCard from '../../../components/StatsCard';
import { TrendingUp, BarChart2, DollarSign, Activity } from 'lucide-react';
import { api } from '../../../lib/api';
import { normalizeTrades } from '../../../lib/trade-utils';
import type { Account, AccountStats, BotStatus, DailyPnl, PolymarketWalletBalance, Strategy, StrategyTemplate, Trade } from '../../../lib/types';

function strategyCategoryText(value: unknown): string {
    let categories: string[] = [];
    if (Array.isArray(value)) categories = value.map(String);
    else if (typeof value === 'string' && value.trim()) {
        try {
            const parsed = JSON.parse(value);
            categories = Array.isArray(parsed) ? parsed.map(String) : value.split(',');
        } catch {
            categories = value.split(',');
        }
    }
    const cleaned = categories.map(v => v.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned.join(', ') : 'all';
}

export default function AccountDetailPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const [account, setAccount] = useState<Account | null>(null);
    const [stats, setStats] = useState<AccountStats | null>(null);
    const [strategy, setStrategy] = useState<Strategy | null>(null);
    const [pnlData, setPnlData] = useState<DailyPnl[]>([]);
    const [trades, setTrades] = useState<Trade[]>([]);
    const [botStatus, setBotStatus] = useState<BotStatus | null>(null);
    const [accountWallet, setAccountWallet] = useState<PolymarketWalletBalance | null>(null);
    const [templates, setTemplates] = useState<StrategyTemplate[]>([]);
    const [selectedTemplateId, setSelectedTemplateId] = useState('');
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [editForm, setEditForm] = useState({
        name: '',
        wallet_address: '',
        source_wallets: '',
        initial_balance: '',
        current_balance: '',
    });

    const load = useCallback(async () => {
        try {
            const [detail, pnl, tradeList, status] = await Promise.all([
                api.accounts.get(id),
                api.pnl.account(id, { days: '30' }),
                api.accounts.trades(id, { limit: '20' }),
                api.status().catch(() => null),
            ]);
            setAccount(detail);
            setStats(detail.stats);
            setStrategy(detail.strategy);
            setAccountWallet(detail.polymarket_wallet ?? status?.polymarket_wallet ?? null);
            setSelectedTemplateId(detail.strategy_template_id ?? '');
            setEditForm({
                name: detail.name,
                wallet_address: detail.wallet_address ?? '',
                source_wallets: (detail.source_wallets ?? []).join('\n'),
                initial_balance: String(detail.initial_balance ?? 0),
                current_balance: String(detail.current_balance ?? 0),
            });
            setPnlData(pnl);
            setTrades(normalizeTrades(tradeList));
            setBotStatus(status);
        } catch (_) {}
        finally { setLoading(false); }
    }, [id]);

    useEffect(() => { void load(); }, [load]);

    useEffect(() => {
        api.strategy.templates.list().then(setTemplates).catch(() => setTemplates([]));
    }, []);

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

    async function handleSaveSettings() {
        if (!account) return;
        const wallets = editForm.source_wallets.split('\n').map(w => w.trim()).filter(Boolean);
        if (wallets.length === 0) {
            alert('Укажите хотя бы один кошелёк для копирования');
            return;
        }
        setSaving(true);
        try {
            const body: Parameters<typeof api.accounts.update>[1] = {
                name: editForm.name.trim(),
                wallet_address: editForm.wallet_address.trim(),
                source_wallets: wallets,
            };
            if (account.mode === 'paper') {
                body.initial_balance = parseFloat(editForm.initial_balance) || 0;
                body.current_balance = parseFloat(editForm.current_balance) || 0;
            }
            await api.accounts.update(account.id, body);
            setEditing(false);
            await load();
            alert('Сохранено. Перезапустите copytrade, чтобы подхватить новые кошельки.');
        } catch (e) {
            alert(e instanceof Error ? e.message : 'Ошибка сохранения');
        } finally {
            setSaving(false);
        }
    }

    if (loading) return <div className="text-center py-16 text-text-muted">Loading...</div>;
    if (!account) return <div className="text-center py-16 text-text-muted">Account not found</div>;

    const pnl = stats?.total_pnl ?? 0;
    const realWallet = account.mode === 'real' ? (accountWallet ?? botStatus?.polymarket_wallet ?? null) : null;
    const displayBalance = realWallet ? (realWallet.portfolio_value ?? realWallet.total) : account.current_balance;
    const balanceSub = realWallet
        ? `Cash $${(realWallet.cash_total ?? realWallet.available ?? 0).toFixed(2)} | Positions $${(realWallet.positions_value ?? 0).toFixed(2)}`
        : `Initial: $${account.initial_balance.toFixed(2)}`;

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

            {botStatus && !botStatus.copytrade_active && (
                <div className="card border-yellow-500/50 bg-yellow-950/20 flex gap-3 items-start">
                    <AlertTriangle className="text-yellow-400 shrink-0 mt-0.5" size={18} />
                    <div>
                        <p className="text-sm font-medium text-yellow-300">Copytrade bot not running</p>
                        <p className="text-xs text-text-muted mt-1">
                            Trades will not appear until the bot is started.
                            Run <code className="text-accent-green">npm run copytrade</code> in the project root (separate terminal).
                        </p>
                        {botStatus.copytrade_last_seen && (
                            <p className="text-xs text-text-muted mt-1 flex items-center gap-1">
                                <Clock size={11} />
                                Last seen {Math.round((botStatus.copytrade_seconds_ago ?? 0) / 60)} min ago
                            </p>
                        )}
                    </div>
                </div>
            )}

            {botStatus?.copytrade_active && botStatus.pending_count > 0 && trades.length === 0 && (
                <div className="card border-blue-500/50 bg-blue-950/20 flex gap-3 items-start">
                    <Clock className="text-blue-400 shrink-0 mt-0.5" size={18} />
                    <div>
                        <p className="text-sm font-medium text-blue-300">{botStatus.pending_count} trade(s) pending</p>
                        <p className="text-xs text-text-muted mt-1">
                            Trades are queued — paper balance may be too low to execute.
                            Check account balance above (needs &gt; $0).
                        </p>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatsCard title="Balance" value={`$${displayBalance.toFixed(2)}`} icon={DollarSign} color="blue" sub={balanceSub} />
                <StatsCard title="Total PnL" value={`${pnl >= 0 ? '+' : ''}$${Math.abs(pnl).toFixed(4)}`} icon={TrendingUp} color={pnl >= 0 ? 'green' : 'red'} sub={`ROI: ${stats?.roi.toFixed(2) ?? '—'}%`} />
                <StatsCard title="Win Rate" value={`${stats?.win_rate.toFixed(1) ?? '—'}%`} icon={BarChart2} color={(stats?.win_rate ?? 0) >= 50 ? 'green' : 'red'} sub={`${stats?.winning_trades ?? 0}W / ${stats?.losing_trades ?? 0}L`} />
                <StatsCard title="Trades" value={stats?.total_trades ?? 0} icon={Activity} color="default" sub={`${stats?.closed_trades ?? 0} closed · ${stats?.open_trades ?? 0} open`} />
                {stats?.avg_entry_coefficient != null && (
                    <StatsCard title="Avg Coef" value={stats.avg_entry_coefficient.toFixed(2)} icon={Activity} color="default" sub="decimal odds at entry" />
                )}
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
                    <p className="text-xs text-text-secondary">
                        Коэф {strategy.min_coefficient ?? 0}–{strategy.max_coefficient ?? 999}
                        · signal {Math.round((strategy.max_signal_age_ms ?? 30000) / 1000)}с
                        · cooldown {Math.round((strategy.market_cooldown_ms ?? 900000) / 60000)} мин
                        · {strategy.match_phase_filter ?? 'all'}
                        · categories {strategyCategoryText(strategy.allowed_categories)}
                        · max/event/24h {strategy.max_daily_trades_per_event ?? 3}
                        · strict cap {Boolean(strategy.strict_order_size ?? true) ? 'on' : 'off'}
                    </p>
                    <div className="flex flex-wrap gap-2 items-end border-t border-border/50 pt-3 mt-2">
                        <div className="flex-1 min-w-[200px]">
                            <label className="text-xs text-text-muted block mb-1">Шаблон стратегии</label>
                            <select className="input" value={selectedTemplateId} onChange={e => setSelectedTemplateId(e.target.value)}>
                                <option value="">— Выберите шаблон —</option>
                                {templates.map(t => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </select>
                        </div>
                        <button type="button" className="btn-primary text-xs" disabled={!selectedTemplateId}
                            onClick={() => { void api.accounts.applyStrategy(id, selectedTemplateId).then(() => load()); }}>
                            Применить
                        </button>
                        {selectedTemplateId ? (
                            <a href={`/strategy?id=${selectedTemplateId}`} className="text-xs text-accent-blue hover:underline self-center">
                                Редактировать шаблон →
                            </a>
                        ) : (
                            <a href="/strategy" className="text-xs text-accent-blue hover:underline self-center">
                                Все стратегии →
                            </a>
                        )}
                    </div>
                    {strategy.rules.length > 0 ? (
                        <div className="overflow-x-auto">
                            <table className="text-sm w-full">
                                <thead>
                                    <tr className="border-b border-border text-left">
                                        <th className="pb-2 pr-3 text-xs text-text-muted font-medium">Цель $ мин</th>
                                        <th className="pb-2 pr-3 text-xs text-text-muted font-medium">Цель $ макс</th>
                                        <th className="pb-2 text-xs text-text-muted font-medium">Наша $</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {strategy.rules.map((r) => (
                                        <tr key={r.id} className="border-b border-border/50">
                                            <td className="py-2 pr-3 text-text-secondary">{r.min_trade_size}</td>
                                            <td className="py-2 pr-3 text-text-secondary">{r.max_trade_size}</td>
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

            <div className="card">
                <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-text-primary">Настройки аккаунта</h2>
                    {!editing ? (
                        <button type="button" className="btn-ghost text-xs" onClick={() => setEditing(true)}>Редактировать</button>
                    ) : (
                        <div className="flex gap-2">
                            <button type="button" className="btn-ghost text-xs" onClick={() => { setEditing(false); void load(); }}>Отмена</button>
                            <button type="button" className="btn-primary text-xs flex items-center gap-1" disabled={saving}
                                onClick={() => { void handleSaveSettings(); }}>
                                <Save size={12} /> {saving ? '…' : 'Сохранить'}
                            </button>
                        </div>
                    )}
                </div>
                {editing ? (
                    <div className="space-y-3">
                        <div>
                            <label className="text-xs text-text-muted block mb-1">Название</label>
                            <input className="input" value={editForm.name} onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} />
                        </div>
                        <div>
                            <label className="text-xs text-text-muted block mb-1">Кошельки за которыми следим *</label>
                            <textarea className="input min-h-[88px] font-mono text-xs resize-y" value={editForm.source_wallets}
                                onChange={e => setEditForm(f => ({ ...f, source_wallets: e.target.value }))} />
                        </div>
                        {account.mode === 'paper' && (
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs text-text-muted block mb-1">Начальный $</label>
                                    <input className="input" type="number" min="0" step="0.01" value={editForm.initial_balance}
                                        onChange={e => setEditForm(f => ({ ...f, initial_balance: e.target.value }))} />
                                </div>
                                <div>
                                    <label className="text-xs text-text-muted block mb-1">Текущий $</label>
                                    <input className="input" type="number" min="0" step="0.01" value={editForm.current_balance}
                                        onChange={e => setEditForm(f => ({ ...f, current_balance: e.target.value }))} />
                                </div>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="space-y-2">
                        <p className="text-xs text-text-muted">Кошельки ({account.source_wallets.length})</p>
                        {account.source_wallets.length > 0 ? account.source_wallets.map(w => (
                            <p key={w} className="text-xs font-mono break-all bg-bg-secondary px-2 py-1 rounded border border-border">{w}</p>
                        )) : <p className="text-xs text-accent-yellow">Не заданы</p>}
                        {account.mode === 'paper' && (
                            <p className="text-xs text-text-secondary">Баланс ${account.current_balance.toFixed(2)} / нач. ${account.initial_balance.toFixed(2)}</p>
                        )}
                    </div>
                )}
            </div>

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
