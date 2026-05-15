'use client';
import { useEffect, useState, useCallback } from 'react';
import { Plus, Trash2, Save, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import type { Account, Strategy, StrategyRule } from '../../lib/types';

export default function StrategyPage() {
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [selectedAccountId, setSelectedAccountId] = useState('');
    const [strategy, setStrategy] = useState<Strategy | null>(null);
    const [rules, setRules] = useState<StrategyRule[]>([]);
    const [saving, setSaving] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        api.accounts.list().then(setAccounts).catch(() => {});
    }, []);

    const loadStrategy = useCallback(async (accountId: string) => {
        if (!accountId) return;
        setLoading(true);
        try {
            const s = await api.strategy.getForAccount(accountId);
            setStrategy(s);
            setRules(s.rules ?? []);
        } catch (_) {
            setStrategy(null);
            setRules([]);
        } finally { setLoading(false); }
    }, []);

    useEffect(() => {
        if (selectedAccountId) void loadStrategy(selectedAccountId);
    }, [selectedAccountId, loadStrategy]);

    function addRule() {
        const nextPriority = rules.length > 0 ? Math.max(...rules.map(r => r.priority)) + 1 : 1;
        setRules(prev => [...prev, {
            id: `new-${Date.now()}`,
            strategy_id: strategy?.id ?? '',
            min_trade_size: 0,
            max_trade_size: 9999,
            order_size_usd: 1,
            priority: nextPriority,
        }]);
    }

    function removeRule(idx: number) {
        setRules(prev => prev.filter((_, i) => i !== idx));
    }

    function updateRule(idx: number, field: keyof StrategyRule, value: number) {
        setRules(prev => prev.map((r, i) => i === idx ? { ...r, [field]: value } : r));
    }

    async function handleSave() {
        if (!strategy) return;
        setSaving(true);
        try {
            await api.strategy.update({
                strategy_id: strategy.id,
                name: strategy.name,
                enabled: strategy.enabled,
                default_size: strategy.default_size,
                rules: rules.map((r, i) => ({
                    min_trade_size: r.min_trade_size,
                    max_trade_size: r.max_trade_size,
                    order_size_usd: r.order_size_usd,
                    priority: i + 1,
                })),
            });
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
            await loadStrategy(selectedAccountId);
        } catch (err) { alert(err instanceof Error ? err.message : 'Save failed'); }
        finally { setSaving(false); }
    }

    async function handleReset() {
        if (!strategy || !confirm('Reset to default rules?')) return;
        await api.strategy.reset(strategy.id);
        await loadStrategy(selectedAccountId);
    }

    return (
        <div className="space-y-5">
            <div>
                <h1 className="text-xl font-bold text-text-primary">Strategy Editor</h1>
                <p className="text-sm text-text-muted mt-0.5">Configure order sizing rules per account</p>
            </div>

            <div className="card">
                <label className="text-xs text-text-muted block mb-2">Select Account</label>
                <select className="input max-w-xs" value={selectedAccountId} onChange={e => setSelectedAccountId(e.target.value)}>
                    <option value="">-- Choose an account --</option>
                    {accounts.map(a => (
                        <option key={a.id} value={a.id}>{a.name} ({a.mode})</option>
                    ))}
                </select>
            </div>

            {loading && <div className="text-center py-8 text-text-muted">Loading strategy...</div>}

            {strategy && !loading && (
                <div className="space-y-4">
                    <div className="card">
                        <h2 className="text-sm font-semibold text-text-primary mb-3">Strategy Settings</h2>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Strategy Name</label>
                                <input
                                    className="input"
                                    value={strategy.name}
                                    onChange={e => setStrategy(s => s ? { ...s, name: e.target.value } : s)}
                                />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Default Order Size ($)</label>
                                <input
                                    className="input"
                                    type="number"
                                    min="0"
                                    step="0.1"
                                    value={strategy.default_size}
                                    onChange={e => setStrategy(s => s ? { ...s, default_size: parseFloat(e.target.value) || 0 } : s)}
                                />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted block mb-1">Enabled</label>
                                <select
                                    className="input"
                                    value={strategy.enabled ? 'true' : 'false'}
                                    onChange={e => setStrategy(s => s ? { ...s, enabled: e.target.value === 'true' } : s)}
                                >
                                    <option value="true">Yes</option>
                                    <option value="false">No</option>
                                </select>
                            </div>
                        </div>
                    </div>

                    <div className="card">
                        <div className="flex items-center justify-between mb-3">
                            <div>
                                <h2 className="text-sm font-semibold text-text-primary">Size Rules</h2>
                                <p className="text-xs text-text-muted mt-0.5">Rules are evaluated in priority order. First match wins.</p>
                            </div>
                            <button className="btn-ghost flex items-center gap-2 text-xs" onClick={addRule}>
                                <Plus size={13} /> Add Rule
                            </button>
                        </div>

                        {rules.length === 0 ? (
                            <div className="text-center py-8 text-text-muted text-sm">
                                No rules yet. Default size (${strategy.default_size}) will be used for all trades.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-border text-left">
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase tracking-wider">#</th>
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase tracking-wider">Source Trade Min ($)</th>
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase tracking-wider">Source Trade Max ($)</th>
                                            <th className="pb-2 pr-3 text-xs text-text-muted font-medium uppercase tracking-wider">Our Order Size ($)</th>
                                            <th className="pb-2 text-xs text-text-muted font-medium uppercase tracking-wider"></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {rules.map((rule, idx) => (
                                            <tr key={rule.id} className="border-b border-border/50">
                                                <td className="py-2 pr-3 text-text-muted text-xs">{idx + 1}</td>
                                                <td className="py-2 pr-3">
                                                    <input
                                                        className="input w-28 text-xs"
                                                        type="number"
                                                        min="0"
                                                        step="0.01"
                                                        value={rule.min_trade_size}
                                                        onChange={e => updateRule(idx, 'min_trade_size', parseFloat(e.target.value) || 0)}
                                                    />
                                                </td>
                                                <td className="py-2 pr-3">
                                                    <input
                                                        className="input w-28 text-xs"
                                                        type="number"
                                                        min="0"
                                                        step="0.01"
                                                        value={rule.max_trade_size}
                                                        onChange={e => updateRule(idx, 'max_trade_size', parseFloat(e.target.value) || 0)}
                                                    />
                                                </td>
                                                <td className="py-2 pr-3">
                                                    <input
                                                        className="input w-28 text-xs"
                                                        type="number"
                                                        min="0"
                                                        step="0.01"
                                                        value={rule.order_size_usd}
                                                        onChange={e => updateRule(idx, 'order_size_usd', parseFloat(e.target.value) || 0)}
                                                    />
                                                </td>
                                                <td className="py-2">
                                                    <button
                                                        className="p-1.5 rounded hover:bg-red-900/30 text-text-muted hover:text-accent-red transition-colors"
                                                        onClick={() => removeRule(idx)}
                                                    >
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
                        <button
                            className="btn-primary flex items-center gap-2"
                            onClick={() => { void handleSave(); }}
                            disabled={saving}
                        >
                            <Save size={14} />
                            {saving ? 'Saving...' : saved ? 'Saved!' : 'Save Changes'}
                        </button>
                        <button
                            className="btn-ghost flex items-center gap-2"
                            onClick={() => { void handleReset(); }}
                        >
                            <RefreshCw size={14} /> Reset to Defaults
                        </button>
                    </div>
                </div>
            )}

            {!selectedAccountId && !loading && (
                <div className="card text-center py-16">
                    <p className="text-text-muted">Select an account to edit its strategy</p>
                </div>
            )}
        </div>
    );
}
