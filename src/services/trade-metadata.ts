import { fetchMarket } from './market-resolver';

export type MatchPhase = 'prematch' | 'live' | 'unknown';
export type TotalSide = 'over' | 'under' | null;
export type BetType = 'total' | 'spread' | 'moneyline' | 'yes_no' | 'unknown';

export interface TradeEnrichment {
    match_phase: MatchPhase;
    total_side: TotalSide;
    total_line: number | null;
    bet_type: BetType;
    sports_market_type: string | null;
    sport_label: string | null;
    market_category: string | null;
    market_tags: string[];
    signal_lag_ms: number | null;
}

const metadataCache = new Map<string, {
    at: number;
    gameStartTime: string | null;
    live: boolean | null;
    sportsMarketType: string | null;
    marketCategory: string | null;
    marketTags: string[];
}>();
const CACHE_TTL_MS = 10 * 60 * 1000;

export function getSignalLagMs(timestampSec?: number): number | null {
    if (timestampSec == null || !Number.isFinite(timestampSec) || timestampSec <= 0) return null;
    const ms = timestampSec < 1_000_000_000_000 ? timestampSec * 1000 : timestampSec;
    return Math.max(0, Date.now() - ms);
}

function inferBetType(text: string): BetType {
    const t = text.toLowerCase();
    if (/over\s*[\d.]+|under\s*[\d.]+|o\/u|total\s*points|тотал/.test(t)) return 'total';
    if (/spread|handicap|фора|\+\d+\.?\d*|-\d+\.?\d*/.test(t)) return 'spread';
    if (/winner|moneyline|to win|побед|ml\b/.test(t)) return 'moneyline';
    if (/\byes\b|\bno\b|да\/нет/.test(t)) return 'yes_no';
    return 'unknown';
}

export function inferTotalFromText(title: string, outcome: string, slug = ''): { side: TotalSide; line: number | null } {
    const text = `${title} ${outcome} ${slug}`.toLowerCase();
    const overMatch = text.match(/\bover\s*([\d.]+)/i) || text.match(/\bo\s*([\d.]+)\b/i);
    const underMatch = text.match(/\bunder\s*([\d.]+)/i) || text.match(/\bu\s*([\d.]+)\b/i);
    if (overMatch) return { side: 'over', line: parseFloat(overMatch[1]) };
    if (underMatch) return { side: 'under', line: parseFloat(underMatch[1]) };
    if (/\bover\b/i.test(outcome) || /^o\b/i.test(outcome.trim())) return { side: 'over', line: null };
    if (/\bunder\b/i.test(outcome) || /^u\b/i.test(outcome.trim())) return { side: 'under', line: null };
    return { side: null, line: null };
}

function inferSportLabel(parts: string[]): string | null {
    const text = parts.filter(Boolean).join(' ').toLowerCase();
    const checks: Array<[RegExp, string]> = [
        [/nfl|american football/, 'nfl'],
        [/nba|basketball/, 'nba'],
        [/nhl|hockey/, 'nhl'],
        [/mlb|baseball/, 'mlb'],
        [/soccer|epl|uefa|mls|premier league/, 'soccer'],
        [/tennis/, 'tennis'],
        [/mma|ufc/, 'mma'],
        [/cs2|dota|esports/, 'esports'],
    ];
    for (const [re, label] of checks) {
        if (re.test(text)) return label;
    }
    return null;
}

function inferMarketCategory(parts: string[], sportLabel: string | null): string | null {
    if (sportLabel) return 'sports';
    const text = parts.filter(Boolean).join(' ').toLowerCase();
    const checks: Array<[RegExp, string]> = [
        [/bitcoin|btc|ethereum|eth|crypto|solana|xrp|doge/, 'crypto'],
        [/election|trump|biden|senate|congress|politic/, 'politics'],
        [/fed|inflation|recession|economy|gdp|cpi|jobs report/, 'economy'],
        [/stock|nasdaq|s&p|finance|earnings|rate cut/, 'finance'],
        [/weather|hurricane|temperature|rain|snow/, 'weather'],
        [/ai|openai|apple|google|tesla|tech/, 'tech'],
        [/movie|oscar|grammy|music|culture|celebrity/, 'culture'],
        [/war|russia|ukraine|israel|geopolitic/, 'geopolitics'],
    ];
    for (const [re, category] of checks) {
        if (re.test(text)) return category;
    }
    return null;
}

function inferPhaseFromGamma(
    tradeTimestampSec: number | undefined,
    gameStartTime: string | null,
    gammaLive: boolean | null
): MatchPhase {
    if (gameStartTime && tradeTimestampSec) {
        const tradeMs = tradeTimestampSec < 1_000_000_000_000 ? tradeTimestampSec * 1000 : tradeTimestampSec;
        const startMs = new Date(gameStartTime).getTime();
        if (Number.isFinite(startMs)) {
            return tradeMs < startMs ? 'prematch' : 'live';
        }
    }
    if (gammaLive === true) return 'live';
    if (gammaLive === false) return 'prematch';
    return 'unknown';
}

async function loadGammaHints(conditionId?: string, slug?: string, tokenId?: string): Promise<{
    gameStartTime: string | null;
    live: boolean | null;
    sportsMarketType: string | null;
    marketCategory: string | null;
    marketTags: string[];
}> {
    if (!conditionId) return { gameStartTime: null, live: null, sportsMarketType: null, marketCategory: null, marketTags: [] };
    const key = conditionId.toLowerCase();
    const cached = metadataCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
        return {
            gameStartTime: cached.gameStartTime,
            live: cached.live,
            sportsMarketType: cached.sportsMarketType,
            marketCategory: cached.marketCategory,
            marketTags: cached.marketTags,
        };
    }
    try {
        const market = await fetchMarket(conditionId, { slug, sampleTokenId: tokenId });
        const hints = {
            gameStartTime: market?.gameStartTime ?? null,
            live: market?.live ?? null,
            sportsMarketType: market?.sportsMarketType ?? null,
            marketCategory: market?.category ?? null,
            marketTags: market?.tags ?? [],
        };
        metadataCache.set(key, { at: Date.now(), ...hints });
        return hints;
    } catch {
        return { gameStartTime: null, live: null, sportsMarketType: null, marketCategory: null, marketTags: [] };
    }
}

export async function enrichTradeMetadata(input: {
    title?: string;
    outcome?: string;
    slug?: string;
    eventSlug?: string;
    conditionId?: string;
    asset?: string;
    timestamp?: number;
    sport?: string;
    sportTitle?: string;
    league?: string;
    marketType?: string;
    market_type?: string;
}): Promise<TradeEnrichment> {
    const title = input.title ?? '';
    const outcome = input.outcome ?? '';
    const slug = input.slug ?? input.eventSlug ?? '';
    const text = [title, outcome, slug, input.marketType, input.market_type].filter(Boolean).join(' ');
    const { side: total_side, line: total_line } = inferTotalFromText(title, outcome, slug);
    const bet_type = inferBetType(text);
    const sport_label = inferSportLabel([
        input.sport ?? '',
        input.sportTitle ?? '',
        input.league ?? '',
        title,
        slug,
    ]);
    const inferredCategory = inferMarketCategory([
        input.sport ?? '',
        input.sportTitle ?? '',
        input.league ?? '',
        title,
        outcome,
        slug,
        input.marketType ?? '',
        input.market_type ?? '',
    ], sport_label);

    const hints = await loadGammaHints(input.conditionId, slug, input.asset);
    const match_phase = inferPhaseFromGamma(input.timestamp, hints.gameStartTime, hints.live);
    const market_tags = Array.from(new Set([
        ...hints.marketTags,
        sport_label,
        bet_type,
        hints.sportsMarketType,
        input.marketType,
        input.market_type,
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)));

    return {
        match_phase,
        total_side,
        total_line,
        bet_type,
        sports_market_type: hints.sportsMarketType,
        sport_label,
        market_category: hints.marketCategory ?? inferredCategory,
        market_tags,
        signal_lag_ms: getSignalLagMs(input.timestamp),
    };
}

/** Sync enrichment without Gamma (fast path). */
export function enrichTradeMetadataSync(input: {
    title?: string;
    outcome?: string;
    slug?: string;
    eventSlug?: string;
    timestamp?: number;
    sport?: string;
    sportTitle?: string;
    league?: string;
    marketType?: string;
    market_type?: string;
}): TradeEnrichment {
    const title = input.title ?? '';
    const outcome = input.outcome ?? '';
    const slug = input.slug ?? input.eventSlug ?? '';
    const text = [title, outcome, slug, input.marketType, input.market_type].filter(Boolean).join(' ');
    const { side: total_side, line: total_line } = inferTotalFromText(title, outcome, slug);
    const bet_type = inferBetType(text);
    const sport_label = inferSportLabel([input.sport ?? '', input.sportTitle ?? '', title, slug]);
    const market_category = inferMarketCategory([
        input.sport ?? '',
        input.sportTitle ?? '',
        title,
        outcome,
        slug,
        input.marketType ?? '',
        input.market_type ?? '',
    ], sport_label);
    return {
        match_phase: 'unknown',
        total_side,
        total_line,
        bet_type,
        sports_market_type: null,
        sport_label,
        market_category,
        market_tags: [sport_label, bet_type, input.marketType, input.market_type]
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0),
        signal_lag_ms: getSignalLagMs(input.timestamp),
    };
}
