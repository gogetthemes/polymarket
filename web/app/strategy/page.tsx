'use client';
import { useEffect, useState, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Plus, Trash2, Save, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import type { StrategyRule, StrategyTemplate } from '../../lib/types';

function coefToPrice(coef: number): number {
    if (coef <= 0) return 0;
    return 1 / coef;
}

type TemplateForm = StrategyTemplate;

const CATEGORY_OPTIONS = [
    { value: 'sports', label: 'Sports' },
    { value: 'tennis', label: 'Tennis' },
    { value: 'soccer', label: 'Soccer' },
    { value: 'basketball', label: 'Basketball' },
    { value: 'baseball', label: 'Baseball' },
    { value: 'hockey', label: 'Hockey' },
    { value: 'mma', label: 'MMA' },
    { value: 'esports', label: 'Esports' },
    { value: 'crypto', label: 'Crypto' },
    { value: 'politics', label: 'Politics' },
    { value: 'elections', label: 'Elections' },
    { value: 'finance', label: 'Finance' },
    { value: 'economy', label: 'Economy' },
    { value: 'weather', label: 'Weather' },
    { value: 'tech', label: 'Tech' },
    { value: 'culture', label: 'Culture' },
    { value: 'geopolitics', label: 'Geopolitics' },
] as const;

function normalizeCategoryList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {}
    return value.split(',').map(v => v.trim()).filter(Boolean);
}

function StrategyEditor() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const urlId = searchParams.get('id') ?? '';

    const [templates, setTemplates] = useState<StrategyTemplate[]>([]);
    const [selectedId, setSelectedId] = useState(urlId);
    const [template, setTemplate] = useState<TemplateForm | null>(null);
    const [rules, setRules] = useState<StrategyRule[]>([]);
    const [saving, setSaving] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saved, setSaved] = useState(false);
    const [creating, setCreating] = useState(false);

    const refreshList = useCallback(async () => {
        const list = await api.strategy.templates.list();
        setTemplates(list);
        return list;
    }, []);

    useEffect(() => {
        void refreshList().catch(() => setTemplates([]));
    }, [refreshList]);

    useEffect(() => {
        if (urlId && urlId !== selectedId) setSelectedId(urlId);
    }, [urlId, selectedId]);

    const loadTemplate = useCallback(async (id: string) => {
        if (!id) {
            setTemplate(null);
            setRules([]);
            return;
        }
        setLoading(true);
        try {
            const t = await api.strategy.templates.get(id);
            setTemplate({
                ...t,
                min_coefficient: t.min_coefficient ?? 2,
                max_coefficient: t.max_coefficient ?? 10,
                max_signal_age_ms: t.max_signal_age_ms ?? 30000,
                market_cooldown_ms: t.market_cooldown_ms ?? 900000,
                match_phase_filter: t.match_phase_filter ?? 'all',
                strict_order_size: t.strict_order_size ?? true,
                max_daily_trades_per_event: t.max_daily_trades_per_event ?? 3,
                allowed_categories: normalizeCategoryList(t.allowed_categories),
            });
            setRules(t.rules ?? []);
        } catch {
            setTemplate(null);
            setRules([]);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (selectedId) {
            router.replace(`/strategy?id=${selectedId}`, { scroll: false });
            void loadTemplate(selectedId);
        } else {
            setTemplate(null);
            setRules([]);
        }
    }, [selectedId, loadTemplate, router]);

    function patchField<K extends keyof TemplateForm>(field: K, value: TemplateForm[K]) {
        setTemplate(t => (t ? { ...t, [field]: value } : t));
    }

    function toggleCategory(value: string) {
        setTemplate(t => {
            if (!t) return t;
            const current = normalizeCategoryList(t.allowed_categories);
            const next = current.includes(value)
                ? current.filter(v => v !== value)
                : [...current, value];
            return { ...t, allowed_categories: next };
        });
    }

    function addRule() {
        const nextPriority = rules.length > 0 ? Math.max(...rules.map(r => r.priority)) + 1 : 1;
        setRules(prev => [...prev, {
            id: `new-${Date.now()}`,
            strategy_id: selectedId,
            min_trade_size: 0,
            max_trade_size: 100,
            order_size_usd: 1,
            priority: nextPriority,
        }]);
    }

    function removeRule(idx: number) {
        setRules(prev => prev.filter((_, i) => i !== idx));
    }

    function updateRule(idx: number, field: 'min_trade_size' | 'max_trade_size' | 'order_size_usd', value: number) {
        setRules(prev => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
    }

    async function handleCreate() {
        const name = prompt('Название новой стратегии');
        if (!name?.trim()) return;
        setCreating(true);
        try {
            const t = await api.strategy.templates.create({ name: name.trim() });
            await refreshList();
            setSelectedId(t.id);
        } catch (err) {
            alert(err instanceof Error ? err.message : 'Не удалось создать');
        } finally {
            setCreating(false);
        }
    }

    async function handleDelete() {
        if (!selectedId || !template) return;
        if (!confirm(`Удалить стратегию «${template.name}»?`)) return;
        try {
            await api.strategy.templates.delete(selectedId);
            const list = await refreshList();
            const next = list[0]?.id ?? '';
            setSelectedId(next);
            if (!next) router.replace('/strategy', { scroll: false });
        } catch (err) {
            alert(err instanceof Error ? err.message : 'Не удалось удалить');
        }
    }

    async function handleSave() {
        if (!template || !selectedId) return;
        const minCoef = template.min_coefficient ?? 0;
        const maxCoef = template.max_coefficient ?? 999;
        setSaving(true);
        try {
            const updated = await api.strategy.templates.update(selectedId, {
                name: template.name,
                default_size: template.default_size,
                min_coefficient: minCoef,
                max_coefficient: maxCoef,
                min_entry_price: maxCoef > 0 ? coefToPrice(maxCoef) : 0,
                max_entry_price: minCoef > 0 ? coefToPrice(minCoef) : 1,
                max_signal_age_ms: template.max_signal_age_ms ?? 30000,
                market_cooldown_ms: template.market_cooldown_ms ?? 900000,
                match_phase_filter: template.match_phase_filter ?? 'all',
                strict_order_size: template.strict_order_size ?? true,
                max_daily_trades_per_event: template.max_daily_trades_per_event ?? 3,
                allowed_categories: normalizeCategoryList(template.allowed_categories),
                min_target_notional: 0,
                max_target_notional: 999999,
                rules: rules.map((r, i) => ({
                    min_trade_size: r.min_trade_size,
                    max_trade_size: r.max_trade_size,
                    order_size_usd: r.order_size_usd,
                    priority: i + 1,
                })),
            });
            setTemplate(updated);
            setRules(updated.rules ?? []);
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
            await refreshList();
        } catch (err) {
            alert(err instanceof Error ? err.message : 'Ошибка сохранения');
        } finally {
            setSaving(false);
        }
    }

    async function handleReset() {
        if (!selectedId || !confirm('Сбросить правила размера к стандартным (0.1 / 1 / 2 / 5 $)?')) return;
        const t = await api.strategy.templates.reset(selectedId);
        setTemplate(t);
        setRules(t.rules ?? []);
    }

    const coefMin = template?.min_coefficient ?? 2;
    const coefMax = template?.max_coefficient ?? 10;
    const selectedCategories = normalizeCategoryList(template?.allowed_categories);

    return (
        <div className="space-y-5">
            <div>
                <h1 className="text-xl font-bold text-text-primary">Стратегии</h1>
                <p className="text-sm text-text-muted mt-0.5">
                    Создайте и отредактируйте шаблон, затем назначьте его аккаунту на странице аккаунта.
                </p>
            </div>

            <div className="card">
                <div className="flex flex-wrap gap-3 items-end">
                    <div className="flex-1 min-w-[200px]">
                        <label className="text-xs text-text-muted block mb-1">Стратегия</label>
                        <select
                            className="input w-full max-w-md"
                            value={selectedId}
                            onChange={e => setSelectedId(e.target.value)}
                        >
                            <option value="">— Выберите или создайте —</option>
                            {templates.map(t => (
                                <option key={t.id} value={t.id}>{t.name}</option>
                            ))}
                        </select>
                    </div>
                    <button type="button" className="btn-primary text-sm flex items-center gap-1.5" disabled={creating}
                        onClick={() => { void handleCreate(); }}>
                        <Plus size={14} /> Новая
                    </button>
                    {selectedId && (
                        <button type="button" className="btn-ghost text-sm text-accent-red flex items-center gap-1.5"
                            onClick={() => { void handleDelete(); }}>
                            <Trash2 size={14} /> Удалить
                        </button>
                    )}
                </div>
            </div>

            {loading && <div className="text-center py-8 text-text-muted">Загрузка...</div>}

            {template && !loading && (
                <div className="space-y-4">
                    <div className="card">
                        <h2 className="text-sm font-semibold text-text-primary mb-3">Основное</h2>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Название</label>
                                <input className="input" value={template.name}
                                    onChange={e => patchField('name', e.target.value)} />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Ставка по умолчанию ($)</label>
                                <input className="input" type="number" min="0" step="0.1" value={template.default_size}
                                    onChange={e => patchField('default_size', parseFloat(e.target.value) || 0)} />
                            </div>
                        </div>
                    </div>

                    <div className="card border-accent-blue/30 bg-accent-blue/5">
                        <h2 className="text-sm font-semibold text-text-primary mb-1">Фильтр сделок</h2>
                        <p className="text-xs text-text-muted mb-3">
                            Копируем только сделки с коэффициентом (decimal odds) в этом диапазоне. Остальные коэффициенты игнорируются.
                        </p>
                        <div className="grid grid-cols-2 gap-3 max-w-md">
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Коэф. от</label>
                                <input className="input" type="number" min="1" step="0.01" value={coefMin}
                                    onChange={e => patchField('min_coefficient', parseFloat(e.target.value) || 1)} />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Коэф. до</label>
                                <input className="input" type="number" min="1" step="0.01" value={coefMax}
                                    onChange={e => patchField('max_coefficient', parseFloat(e.target.value) || 999)} />
                            </div>
                        </div>
                    </div>

                    <div className="card">
                        <h2 className="text-sm font-semibold text-text-primary mb-1">Скорость и режим</h2>
                        <p className="text-xs text-text-muted mb-3">
                            Ограничения по времени сигнала, пауза на рынок и prematch/live — отдельно от фильтра по коэффициенту.
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Max signal age (сек)</label>
                                <input className="input" type="number" min="0" step="1"
                                    value={Math.round((template.max_signal_age_ms ?? 30000) / 1000)}
                                    onChange={e => patchField('max_signal_age_ms', Math.max(0, parseInt(e.target.value, 10) || 0) * 1000)} />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Cooldown (мин)</label>
                                <input className="input" type="number" min="0" step="1"
                                    value={Math.round((template.market_cooldown_ms ?? 900000) / 60000)}
                                    onChange={e => patchField('market_cooldown_ms', Math.max(0, parseInt(e.target.value, 10) || 0) * 60000)} />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Prematch / Live</label>
                                <select className="input" value={template.match_phase_filter ?? 'all'}
                                    onChange={e => patchField('match_phase_filter', e.target.value as 'all' | 'prematch' | 'live')}>
                                    <option value="all">Все</option>
                                    <option value="prematch">Prematch</option>
                                    <option value="live">Live</option>
                                </select>
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Max bets / event / 24h</label>
                                <input className="input" type="number" min="0" step="1"
                                    value={template.max_daily_trades_per_event ?? 3}
                                    onChange={e => patchField('max_daily_trades_per_event', Math.max(0, parseInt(e.target.value, 10) || 0))} />
                            </div>
                            <label className="flex items-center gap-2 rounded border border-border bg-bg-secondary px-3 py-2 text-xs text-text-secondary">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4"
                                    checked={Boolean(template.strict_order_size ?? true)}
                                    onChange={e => patchField('strict_order_size', e.target.checked)}
                                />
                                <span>Strict stake cap</span>
                            </label>
                        </div>
                    </div>

                    <div className="card">
                        <div className="flex items-center justify-between gap-3 mb-3">
                            <div>
                                <h2 className="text-sm font-semibold text-text-primary">Категории ставок</h2>
                                <p className="text-xs text-text-muted mt-0.5">
                                    Пустой выбор означает все категории.
                                </p>
                            </div>
                            {selectedCategories.length > 0 && (
                                <button type="button" className="btn-ghost text-xs"
                                    onClick={() => patchField('allowed_categories', [])}>
                                    Clear
                                </button>
                            )}
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                            {CATEGORY_OPTIONS.map(option => (
                                <label key={option.value}
                                    className={`flex items-center gap-2 rounded border px-3 py-2 text-xs transition-colors ${
                                        selectedCategories.includes(option.value)
                                            ? 'border-accent-blue bg-accent-blue/10 text-text-primary'
                                            : 'border-border bg-bg-secondary text-text-secondary'
                                    }`}>
                                    <input
                                        type="checkbox"
                                        className="h-4 w-4"
                                        checked={selectedCategories.includes(option.value)}
                                        onChange={() => toggleCategory(option.value)}
                                    />
                                    <span>{option.label}</span>
                                </label>
                            ))}
                        </div>
                    </div>

                    <div className="card">
                        <div className="flex items-center justify-between mb-3">
                            <div>
                                <h2 className="text-sm font-semibold text-text-primary">Правила размера ставки</h2>
                                <p className="text-xs text-text-muted mt-0.5">
                                    Диапазоны «цель $ мин/макс» — какие сделки копируем и на какую сумму. Без отдельного лимита «от $100».
                                </p>
                            </div>
                            <button type="button" className="btn-ghost flex items-center gap-2 text-xs" onClick={addRule}>
                                <Plus size={13} /> Добавить
                            </button>
                        </div>
                        {rules.length === 0 ? (
                            <p className="text-sm text-text-muted py-4 text-center">
                                Нет правил — используется ставка по умолчанию (${template.default_size}).
                            </p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-border text-left">
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase">#</th>
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase">Цель $ мин</th>
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase">Цель $ макс</th>
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase">Наша $</th>
                                            <th className="pb-2" />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {rules.map((rule, idx) => (
                                            <tr key={rule.id} className="border-b border-border/50">
                                                <td className="py-2 pr-3 text-text-muted text-xs">{idx + 1}</td>
                                                <td className="py-2 pr-3">
                                                    <input className="input w-28 text-xs" type="number" min="0" step="0.01"
                                                        value={rule.min_trade_size}
                                                        onChange={e => updateRule(idx, 'min_trade_size', parseFloat(e.target.value) || 0)} />
                                                </td>
                                                <td className="py-2 pr-3">
                                                    <input className="input w-28 text-xs" type="number" min="0" step="0.01"
                                                        value={rule.max_trade_size}
                                                        onChange={e => updateRule(idx, 'max_trade_size', parseFloat(e.target.value) || 0)} />
                                                </td>
                                                <td className="py-2 pr-3">
                                                    <input className="input w-24 text-xs" type="number" min="0" step="0.01"
                                                        value={rule.order_size_usd}
                                                        onChange={e => updateRule(idx, 'order_size_usd', parseFloat(e.target.value) || 0)} />
                                                </td>
                                                <td className="py-2">
                                                    <button type="button" className="p-1.5 rounded hover:bg-red-900/30 text-text-muted hover:text-accent-red"
                                                        onClick={() => removeRule(idx)}>
                                                        <Trash2 size={13} />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    <div className="flex items-center gap-3">
                        <button type="button" className="btn-primary flex items-center gap-2" disabled={saving}
                            onClick={() => { void handleSave(); }}>
                            <Save size={14} />
                            {saving ? 'Сохранение...' : saved ? 'Сохранено!' : 'Сохранить'}
                        </button>
                        <button type="button" className="btn-ghost flex items-center gap-2"
                            onClick={() => { void handleReset(); }}>
                            <RefreshCw size={14} /> Сбросить правила
                        </button>
                    </div>
                </div>
            )}

            {!selectedId && !loading && (
                <div className="card text-center py-16">
                    <p className="text-text-muted">Выберите стратегию из списка или нажмите «Новая»</p>
                </div>
            )}
        </div>
    );
}

function StrategyPageFallback() {
    return <div className="text-center py-16 text-text-muted">Загрузка...</div>;
}

export default function StrategyPage() {
    return (
        <Suspense fallback={<StrategyPageFallback />}>
            <StrategyEditor />
        </Suspense>
    );
}
