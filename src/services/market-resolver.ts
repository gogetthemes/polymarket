import db from '../db/database';
import { recordPnl } from '../core/pnl-engine';
import { emitEvent } from '../api/websocket-server';
import type { Trade } from '../db/types';

const GAMMA_API = 'https://gamma-api.polymarket.com';

/** How often to check for market resolution (default 30s) */
const DEFAULT_SETTLEMENT_INTERVAL_MS = 30000;

/** Don't re-query unresolved markets too often (default 45s) */
const MARKET_REFRESH_COOLDOWN_MS = 45000;

/** In-memory cooldown tracker: conditionId -> lastCheckTimestamp */
const marketCooldowns = new Map<string, number>();

/** Cache gamma numeric market id by conditionId (from slug lookups) */
const gammaIdByCondition = new Map<string, number>();

interface GammaToken {
    token_id: string;
    outcome: string;
    winner?: boolean;
    price?: number;
}

interface GammaMarket {
    conditionId: string;
    slug?: string;
    category?: string | null;
    tags?: string[];
    closed: boolean;
    resolved: boolean;
    resolutionTime?: string;
    is_50_50_outcome?: boolean;
    tokens?: GammaToken[];
    outcomePrices?: string | string[];
    outcomes?: string | string[];
    endDate?: string;
    gameStartTime?: string | null;
    live?: boolean | null;
    sportsMarketType?: string | null;
}

interface GammaMarketRaw {
    conditionId?: string;
    condition_id?: string;
    slug?: string;
    closed?: boolean;
    resolved?: boolean;
    resolutionTime?: string;
    gameStartTime?: string;
    live?: boolean;
    sportsMarketType?: string;
    category?: string;
    subcategory?: string;
    tags?: unknown;
    events?: unknown;
    series?: unknown;
    is_50_50_outcome?: boolean;
    tokens?: Array<{ token_id?: string; tokenId?: string; outcome?: string; winner?: boolean; price?: number }>;
    outcomePrices?: string | string[];
    outcomes?: string | string[];
    endDate?: string;
    clobTokenIds?: string | string[];
    id?: number;
}

function addCategoryValue(values: Set<string>, value: unknown): void {
    if (typeof value === 'string' && value.trim()) values.add(value.trim());
    else if (typeof value === 'number' && Number.isFinite(value)) values.add(String(value));
}

function collectTagValues(values: Set<string>, raw: unknown): void {
    if (!raw) return;
    if (typeof raw === 'string') {
        try {
            collectTagValues(values, JSON.parse(raw));
            return;
        } catch {
            addCategoryValue(values, raw);
            return;
        }
    }
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
        if (!item) continue;
        if (typeof item === 'string' || typeof item === 'number') {
            addCategoryValue(values, item);
            continue;
        }
        if (typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        addCategoryValue(values, obj.label);
        addCategoryValue(values, obj.slug);
        addCategoryValue(values, obj.title);
        addCategoryValue(values, obj.category);
        addCategoryValue(values, obj.subcategory);
        collectTagValues(values, obj.tags);
        collectTagValues(values, obj.categories);
    }
}

function collectMarketTags(raw: GammaMarketRaw): string[] {
    const values = new Set<string>();
    addCategoryValue(values, raw.category);
    addCategoryValue(values, raw.subcategory);
    collectTagValues(values, raw.tags);
    collectTagValues(values, raw.events);
    collectTagValues(values, raw.series);
    return Array.from(values);
}

function parseJsonArray(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String);
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed.map(String) : [];
        } catch {
            return [];
        }
    }
    return [];
}

function parsePrices(value: unknown): number[] {
    if (Array.isArray(value)) return value.map(Number);
    if (typeof value === 'string') {
        try { return JSON.parse(value).map(Number); } catch { return []; }
    }
    return [];
}

function normalizeConditionId(id: string): string {
    return id.trim().toLowerCase();
}

function rawConditionId(m: GammaMarketRaw): string {
    return m.conditionId || m.condition_id || '';
}

/** Build tokens with winner flags from Gamma fields (API often omits tokens array). */
function buildTokensFromRaw(m: GammaMarketRaw): GammaToken[] {
    if (m.tokens?.length) {
        return m.tokens.map(t => ({
            token_id: String(t.token_id ?? t.tokenId ?? ''),
            outcome: t.outcome ?? '',
            winner: t.winner === true,
            price: typeof t.price === 'number' ? t.price : Number(t.price),
        }));
    }

    const ids = parseJsonArray(m.clobTokenIds);
    const prices = parsePrices(m.outcomePrices);
    const outcomes = parseJsonArray(m.outcomes);
    if (ids.length === 0) return [];

    const is5050 = m.is_50_50_outcome === true
        || (prices.length >= 2
            && prices.every(p => Math.abs(p - 0.5) < 0.06));

    let winnerIndex = -1;
    if (!is5050 && prices.length > 0) {
        const maxPrice = Math.max(...prices);
        if (maxPrice >= 0.99) {
            winnerIndex = prices.findIndex(p => p >= 0.99);
        }
    }

    return ids.map((id, i) => ({
        token_id: id,
        outcome: outcomes[i] ?? `Outcome ${i + 1}`,
        price: prices[i],
        winner: is5050 ? undefined : i === winnerIndex,
    }));
}

function normalizeGammaMarket(raw: GammaMarketRaw): GammaMarket {
    const conditionId = rawConditionId(raw);
    const tokens = buildTokensFromRaw(raw);
    const prices = parsePrices(raw.outcomePrices);
    const is5050 = raw.is_50_50_outcome === true
        || (prices.length >= 2 && prices.every(p => Math.abs(p - 0.5) < 0.06));

    const resolvedByPrices = prices.some(p => p >= 0.99) || is5050;
    const closed = raw.closed === true;
    const resolved = raw.resolved === true || (closed && resolvedByPrices);

    if (raw.id != null && conditionId) {
        gammaIdByCondition.set(normalizeConditionId(conditionId), raw.id);
    }

    return {
        conditionId,
        slug: raw.slug,
        category: raw.category ?? null,
        tags: collectMarketTags(raw),
        closed,
        resolved,
        resolutionTime: raw.resolutionTime,
        is_50_50_outcome: is5050,
        tokens,
        outcomePrices: raw.outcomePrices,
        outcomes: raw.outcomes,
        endDate: raw.endDate,
        gameStartTime: raw.gameStartTime ?? null,
        live: raw.live ?? null,
        sportsMarketType: raw.sportsMarketType ?? null,
    };
}

async function fetchJson(url: string): Promise<unknown | null> {
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) {
            console.log(`[Resolver] API error ${res.status}: ${res.statusText} — ${url}`);
            return null;
        }
        return await res.json();
    } catch (e) {
        console.log(`[Resolver] Fetch error: ${url} —`, e instanceof Error ? e.message : String(e));
        return null;
    }
}

function findMarketInList(data: unknown, conditionId: string): GammaMarket | null {
    if (!Array.isArray(data)) return null;
    const target = normalizeConditionId(conditionId);
    const raw = data.find(
        (m: GammaMarketRaw) => m && normalizeConditionId(rawConditionId(m)) === target
    ) as GammaMarketRaw | undefined;
    return raw ? normalizeGammaMarket(raw) : null;
}

export interface FetchMarketOptions {
    slug?: string;
    sampleTokenId?: string;
}

/**
 * Fetch market data from Gamma API.
 * GET /markets/{conditionId} is invalid — Gamma expects numeric id or slug.
 */
export async function fetchMarket(conditionId: string, options: FetchMarketOptions = {}): Promise<GammaMarket | null> {
    const { slug, sampleTokenId } = options;

    // 1) Slug endpoint (most reliable when slug is stored on the trade)
    if (slug) {
        const data = await fetchJson(`${GAMMA_API}/markets/slug/${encodeURIComponent(slug)}`);
        if (data && typeof data === 'object' && !('error' in (data as object))) {
            const market = normalizeGammaMarket(data as GammaMarketRaw);
            if (market.conditionId && normalizeConditionId(market.conditionId) === normalizeConditionId(conditionId)) {
                return market;
            }
        }
    }

    // 2) Cached gamma numeric id
    const cachedId = gammaIdByCondition.get(normalizeConditionId(conditionId));
    if (cachedId != null) {
        const data = await fetchJson(`${GAMMA_API}/markets/${cachedId}`);
        if (data && typeof data === 'object' && !('error' in (data as object))) {
            const market = normalizeGammaMarket(data as GammaMarketRaw);
            if (normalizeConditionId(market.conditionId) === normalizeConditionId(conditionId)) {
                return market;
            }
        }
    }

    // 3) Lookup by CLOB token id (trade.asset), filter exact conditionId
    if (sampleTokenId) {
        const data = await fetchJson(
            `${GAMMA_API}/markets?clob_token_ids[]=${encodeURIComponent(sampleTokenId)}&limit=50`
        );
        const market = findMarketInList(data, conditionId);
        if (market) return market;
    }

    // 4) condition_ids[] query + filter (API may ignore filter; scan results)
    const byCondition = await fetchJson(
        `${GAMMA_API}/markets?condition_ids[]=${encodeURIComponent(conditionId)}&limit=100`
    );
    const fromCondition = findMarketInList(byCondition, conditionId);
    if (fromCondition) return fromCondition;

    console.log(`[Resolver] No market data for conditionId ${conditionId} (slug=${slug ?? 'none'})`);
    return null;
}

function isOnCooldown(conditionId: string): boolean {
    const last = marketCooldowns.get(conditionId);
    if (!last) return false;
    return Date.now() - last < MARKET_REFRESH_COOLDOWN_MS;
}

function setCooldown(conditionId: string): void {
    marketCooldowns.set(conditionId, Date.now());
}

/**
 * Determine payout for a trade given resolved market data.
 * - 50/50 outcome → payout 0.5, status DRAW
 * - Otherwise check token.winner: our token won → payout 1.0 status WIN, else 0.0 status LOSS
 */
function resolveTradePayout(trade: Trade, market: GammaMarket): { status: Trade['status']; payout: number } {
    if (market.is_50_50_outcome) {
        console.log(`[Resolver] 50/50 outcome market, payout=0.5, status=DRAW for ${trade.market?.substring(0, 30)}`);
        return { status: 'DRAW', payout: 0.5 };
    }

    const tokens = market.tokens ?? [];
    const winningToken = tokens.find(t => t.winner === true);

    if (winningToken) {
        const ourTokenId = (trade.asset ?? '').toLowerCase();
        const winnerTokenId = (winningToken.token_id ?? '').toLowerCase();
        const won = ourTokenId === winnerTokenId;
        console.log(`[Resolver] Our token: ${ourTokenId.substring(0, 20)}..., Winner: ${winnerTokenId.substring(0, 20)}..., Won: ${won}`);
        return { status: won ? 'WIN' : 'LOSS', payout: won ? 1.0 : 0.0 };
    }

    // Fallback: match asset index in clobTokenIds / prices
    const prices = parsePrices(market.outcomePrices);
    const tokenIds = tokens.map(t => t.token_id);
    const ourIndex = tokenIds.findIndex(id => id.toLowerCase() === (trade.asset ?? '').toLowerCase());

    if (ourIndex >= 0 && prices.length > ourIndex) {
        const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
        if (maxPrice >= 0.99) {
            const won = prices[ourIndex] >= 0.99;
            console.log(`[Resolver] Price fallback index=${ourIndex} price=${prices[ourIndex]} won=${won}`);
            return { status: won ? 'WIN' : 'LOSS', payout: won ? 1.0 : 0.0 };
        }
    }

    console.log(`[Resolver] Cannot determine winner for ${trade.market?.substring(0, 30)} — keeping OPEN`);
    return { status: 'OPEN', payout: 0 };
}

function isMarketResolved(market: GammaMarket): boolean {
    if (market.resolved) return true;
    if (!market.closed) return false;
    const prices = parsePrices(market.outcomePrices);
    if (market.is_50_50_outcome) return true;
    return prices.some(p => p >= 0.99) || prices.every(p => Math.abs(p - 0.5) < 0.06);
}

async function fetchMarketByTokenId(asset: string, slug?: string): Promise<GammaMarket | null> {
    if (slug) {
        const data = await fetchJson(`${GAMMA_API}/markets/slug/${encodeURIComponent(slug)}`);
        if (data && typeof data === 'object' && !('error' in (data as object))) {
            return normalizeGammaMarket(data as GammaMarketRaw);
        }
    }
    const data = await fetchJson(
        `${GAMMA_API}/markets?clob_token_ids[]=${encodeURIComponent(asset)}&limit=20`
    );
    if (Array.isArray(data) && data.length > 0) {
        return normalizeGammaMarket(data[0] as GammaMarketRaw);
    }
    return null;
}

function settleTradesForMarket(trades: Trade[], market: GammaMarket): void {
    for (const trade of trades) {
        const { status: newStatus, payout } = resolveTradePayout(trade, market);

        if (newStatus === 'OPEN') continue;

        const pnl = (payout - trade.price) * trade.size;
        const now = new Date().toISOString();

        db.prepare(
            "UPDATE trades SET status = ?, exit_time = ?, exit_price = ?, end_date = ? WHERE id = ?"
        ).run(newStatus, market.resolutionTime ?? now, payout, market.endDate ?? null, trade.id);

        const totalReturn = trade.size * payout;

        if (trade.mode === 'paper' && totalReturn !== 0) {
            db.prepare('UPDATE accounts SET current_balance = current_balance + ? WHERE id = ?')
                .run(totalReturn, trade.account_id);
        }

        recordPnl(trade.account_id, trade.id, pnl, 0);

        emitEvent({
            type: 'POSITION_CLOSED',
            timestamp: now,
            data: {
                tradeId: trade.id,
                accountId: trade.account_id,
                asset: trade.asset,
                exitPrice: payout,
                pnl,
                status: newStatus,
                mode: trade.mode,
            },
        });

        emitEvent({ type: 'PNL_UPDATED', timestamp: now, data: { accountId: trade.account_id, realized_pnl: pnl } });
        emitEvent({ type: 'BALANCE_UPDATED', timestamp: now, data: { accountId: trade.account_id } });

        console.log(`[Resolver] ${newStatus} | ${trade.market?.substring(0, 30)} | payout=${payout} | PnL: ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(4)}`);
    }
}

export async function resolveOpenTrades(): Promise<{ settled: number; stillOpen: number }> {
    const openTrades = db.prepare(
        "SELECT * FROM trades WHERE status = 'OPEN' ORDER BY entry_time ASC"
    ).all() as Trade[];

    if (openTrades.length === 0) {
        console.log('[Resolver] No open trades to check');
        return { settled: 0, stillOpen: 0 };
    }

    const openBefore = openTrades.length;
    console.log(`[Resolver] Checking ${openBefore} open trades...`);

    const byCondition = new Map<string, Trade[]>();
    const byAsset = new Map<string, Trade[]>();
    for (const trade of openTrades) {
        const key = trade.condition_id;
        if (key) {
            if (!byCondition.has(key)) byCondition.set(key, []);
            byCondition.get(key)!.push(trade);
        } else if (trade.asset) {
            if (!byAsset.has(trade.asset)) byAsset.set(trade.asset, []);
            byAsset.get(trade.asset)!.push(trade);
        } else {
            console.log(`[Resolver] Trade missing condition_id and asset: ${trade.market}`);
        }
    }

    if (byAsset.size > 0) {
        console.log(`[Resolver] ${byAsset.size} asset groups without condition_id`);
    }

    console.log(`[Resolver] Processing ${byCondition.size} condition_ids, ${byAsset.size} asset-only groups`);

    for (const [conditionId, trades] of byCondition) {
        if (isOnCooldown(conditionId)) {
            continue;
        }

        const slug = trades.find(t => t.market_slug)?.market_slug;
        const sampleTokenId = trades.find(t => t.asset)?.asset;

        const market = await fetchMarket(conditionId, { slug, sampleTokenId });
        if (!market) continue;

        if (!isMarketResolved(market)) {
            setCooldown(conditionId);
            continue;
        }

        console.log(`[Resolver] Settling ${trades.length} trade(s) for conditionId ${conditionId.substring(0, 12)}...`);
        settleTradesForMarket(trades, market);

        await new Promise(r => setTimeout(r, 150));
    }

    for (const [asset, trades] of byAsset) {
        const cooldownKey = `asset:${asset}`;
        if (isOnCooldown(cooldownKey)) continue;

        const slug = trades.find(t => t.market_slug)?.market_slug;
        const market = await fetchMarketByTokenId(asset, slug);
        if (!market) continue;

        if (!isMarketResolved(market)) {
            setCooldown(cooldownKey);
            continue;
        }

        console.log(`[Resolver] Settling ${trades.length} trade(s) by asset ${asset.substring(0, 12)}...`);
        settleTradesForMarket(trades, market);

        await new Promise(r => setTimeout(r, 150));
    }

    const stillOpen = (db.prepare("SELECT COUNT(*) as c FROM trades WHERE status = 'OPEN'").get() as { c: number }).c;
    const settled = Math.max(0, openBefore - stillOpen);
    if (settled > 0) {
        console.log(`[Resolver] Settled ${settled} trade(s); ${stillOpen} still OPEN`);
    }
    return { settled, stillOpen };
}

export function startMarketResolver(intervalMs = DEFAULT_SETTLEMENT_INTERVAL_MS): ReturnType<typeof setInterval> {
    const seconds = intervalMs / 1000;
    console.log(`[Resolver] Market resolver started (every ${seconds}s, cooldown ${MARKET_REFRESH_COOLDOWN_MS / 1000}s per market)`);
    resolveOpenTrades().catch(e => console.error('[Resolver] Error:', e));
    return setInterval(() => {
        resolveOpenTrades().catch(e => console.error('[Resolver] Error:', e));
    }, intervalMs);
}
