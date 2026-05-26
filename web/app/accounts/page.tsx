'use client';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Plus, Pause, Play, Trash2, RotateCcw, ChevronRight } from 'lucide-react';
import { api } from '../../lib/api';
import type { Account, StrategyTemplate } from '../../lib/types';

export default function AccountsPage() {
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [loading, setLoading] = useState(true);
    const [showCreate, setShowCreate] = useState(false);
    const [templates, setTemplates] = useState<StrategyTemplate[]>([]);
    const [form, setForm] = useState({
        name: '', wallet_address: '', source_wallets: '', mode: 'paper' as 'paper' | 'real',
        initial_balance: '1000', default_order_size: '1', strategy_template_id: '', strategy_name: '',
    });
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        try { setAccounts(await api.accounts.list()); }
        catch (_) {}
        finally { setLoading(false); }
    }, []);

    useEffect(() => { void load(); }, [load]);

    useEffect(() => {
        if (showCreate) {
            api.strategy.templates.list().then(setTemplates).catch(() => setTemplates([]));
        }
    }, [showCreate]);

    async function handleCreate(e: React.FormEvent) {
        e.preventDefault();
        setSaving(true);
        try {
            const sourceWallets = form.source_wallets.split('\n').map(w => w.trim()).filter(Boolean);
            if (sourceWallets.length === 0) {
                alert('Укажите хотя бы один кошелёк для копирования');
                setSaving(false);
                return;
            }
            await api.accounts.create({
                name: form.name,
                wallet_address: form.wallet_address,
                source_wallets: sourceWallets,
                mode: form.mode,
                initial_balance: parseFloat(form.initial_balance) || 1000,
                default_order_size: form.strategy_template_id ? undefined : (parseFloat(form.default_order_size) || 1),
                strategy_template_id: form.strategy_template_id || undefined,
                strategy_name: form.strategy_name || undefined,
            });
            setShowCreate(false);
            setForm({
                name: '', wallet_address: '', source_wallets: '', mode: 'paper',
                initial_balance: '1000', default_order_size: '1', strategy_template_id: '', strategy_name: '',
            });
            await load();
        } catch (err) { alert(err instanceof Error ? err.message : 'Error'); }
        finally { setSaving(false); }
    }

    async function togglePause(acc: Account) {
        if (acc.is_active) await api.accounts.pause(acc.id);
        else await api.accounts.resume(acc.id);
        await load();
    }

    async function handleDelete(id: string) {
        if (!confirm('Delete this account? This cannot be undone.')) return;
        await api.accounts.delete(id);
        await load();
    }

    async function handleReset(id: string) {
        if (!confirm('Reset paper account to initial balance?')) return;
        await api.accounts.reset(id);
        await load();
    }

    const pnlColor = (val: number) => val > 0 ? 'text-accent-green' : val < 0 ? 'text-accent-red' : 'text-text-muted';

    return (
        <div className="space-y-5">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-xl font-bold text-text-primary">Accounts</h1>
                    <p className="text-sm text-text-muted mt-0.5">{accounts.length} account{accounts.length !== 1 ? 's' : ''}</p>
                </div>
                <button className="btn-primary flex items-center gap-2" onClick={() => setShowCreate(true)}>
                    <Plus size={15} /> New Account
                </button>
            </div>

            {showCreate && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
                    <div className="bg-bg-secondary border border-border rounded-xl p-6 w-full max-w-md">
                        <h2 className="text-base font-semibold mb-4">Create Account</h2>
                        <form onSubmit={(e) => { void handleCreate(e); }} className="space-y-3">
                            <div>
                                <label className="text-xs text-text-muted mb-1 block">Name *</label>
                                <input className="input" value={form.name} onChange={e => setForm(f => ({...f, name: e.target.value}))} required placeholder="e.g. Paper Account 1" />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted mb-1 block">Our Wallet Address (for real trading)</label>
                                <input className="input" value={form.wallet_address} onChange={e => setForm(f => ({...f, wallet_address: e.target.value}))} placeholder="0x..." />
                            </div>
                            <div>
                                <label className="text-xs text-text-muted mb-1 block">Target Wallets to Copy (one per line) *</label>
                                <textarea className="input min-h-[80px] resize-none" value={form.source_wallets} onChange={e => setForm(f => ({...f, source_wallets: e.target.value}))} placeholder="0xabc...\n0xdef..." />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs text-text-muted mb-1 block">Mode</label>
                                    <select className="input" value={form.mode} onChange={e => setForm(f => ({...f, mode: e.target.value as 'paper' | 'real'}))}>
                                        <option value="paper">Paper (virtual)</option>
                                        <option value="real">Real (live money)</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="text-xs text-text-muted mb-1 block">Initial Balance ($)</label>
                                    <input className="input" type="number" value={form.initial_balance} onChange={e => setForm(f => ({...f, initial_balance: e.target.value}))} min="0" />
                                </div>
                            </div>
                            <div>
                                <label className="text-xs text-text-muted mb-1 block">Strategy template</label>
                                <select className="input" value={form.strategy_template_id} onChange={e => setForm(f => ({ ...f, strategy_template_id: e.target.value }))}>
                                    <option value="">— Default (built-in rules) —</option>
                                    {templates.map(t => (
                                        <option key={t.id} value={t.id}>{t.name}</option>
                                    ))}
                                </select>
                                <p className="text-xs text-text-muted/60 mt-1">
                                    <a href="/strategy" className="text-accent-blue hover:underline">Create templates</a> in Strategy page
                                </p>
                            </div>
                            {!form.strategy_template_id && (
                                <div>
                                    <label className="text-xs text-text-muted mb-1 block">Default Order Size ($)</label>
                                    <input className="input" type="number" value={form.default_order_size} onChange={e => setForm(f => ({...f, default_order_size: e.target.value}))} min="0.01" step="0.5" />
                                </div>
                            )}
                            <div>
                                <label className="text-xs text-text-muted mb-1 block">Strategy display name (optional)</label>
                                <input className="input" value={form.strategy_name} onChange={e => setForm(f => ({...f, strategy_name: e.target.value}))} placeholder="e.g. Low odds only" />
                            </div>
                            <div className="flex gap-3 pt-2">
                                <button type="submit" className="btn-primary flex-1" disabled={saving}>{saving ? 'Creating...' : 'Create'}</button>
                                <button type="button" className="btn-ghost flex-1" onClick={() => setShowCreate(false)}>Cancel</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {loading ? (
                <div className="text-center py-16 text-text-muted">Loading...</div>
            ) : accounts.length === 0 ? (
                <div className="card text-center py-16">
                    <p className="text-text-muted mb-3">No accounts yet</p>
                    <button className="btn-primary" onClick={() => setShowCreate(true)}>Create your first account</button>
                </div>
            ) : (
                <div className="space-y-3">
                    {accounts.map(acc => (
                        <div key={acc.id} className="card hover:border-border/80 transition-colors">
                            <div className="flex items-center gap-4">
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <Link href={`/accounts/${acc.id}`} className="font-semibold text-text-primary hover:text-accent-blue transition-colors">
                                            {acc.name}
                                        </Link>
                                        <span className={acc.mode === 'real' ? 'badge-green' : 'badge-blue'}>{acc.mode.toUpperCase()}</span>
                                        <span className={acc.is_active ? 'badge-green' : 'badge-gray'}>{acc.is_active ? 'Active' : 'Paused'}</span>
                                    </div>
                                    <div className="flex items-center gap-4 mt-1.5 text-xs text-text-secondary">
                                        <span>Balance: <span className="font-medium text-text-primary">${acc.current_balance.toFixed(2)}</span></span>
                                        <span>Initial: ${acc.initial_balance.toFixed(2)}</span>
                                        {acc.source_wallets.length > 0 && (
                                            <span>Copying: {acc.source_wallets.length} wallet{acc.source_wallets.length !== 1 ? 's' : ''}</span>
                                        )}
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5 flex-shrink-0">
                                    <Link href={`/accounts/${acc.id}`} className="p-2 rounded-md hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors">
                                        <ChevronRight size={15} />
                                    </Link>
                                    <button className="p-2 rounded-md hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors" onClick={() => { void togglePause(acc); }} title={acc.is_active ? 'Pause' : 'Resume'}>
                                        {acc.is_active ? <Pause size={14} /> : <Play size={14} />}
                                    </button>
                                    {acc.mode === 'paper' && (
                                        <button className="p-2 rounded-md hover:bg-bg-hover text-text-muted hover:text-accent-yellow transition-colors" onClick={() => { void handleReset(acc.id); }} title="Reset paper balance">
                                            <RotateCcw size={14} />
                                        </button>
                                    )}
                                    <button className="p-2 rounded-md hover:bg-red-900/30 text-text-muted hover:text-accent-red transition-colors" onClick={() => { void handleDelete(acc.id); }} title="Delete">
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
