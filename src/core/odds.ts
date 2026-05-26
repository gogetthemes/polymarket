/** Polymarket: price = implied probability (0–1). Decimal odds (coefficient) = 1 / price. */

export function priceToCoefficient(price: number): number {
    if (!price || price <= 0) return 0;
    return 1 / price;
}

/** Implied win % from decimal odds */
export function coefficientToImpliedProb(coefficient: number): number {
    if (!coefficient || coefficient <= 0) return 0;
    return 1 / coefficient;
}

export function formatCoefficient(coefficient: number, decimals = 2): string {
    if (!coefficient || !Number.isFinite(coefficient)) return '—';
    return coefficient.toFixed(decimals);
}

/** Profit % if outcome pays $1/share: (coefficient - 1) * 100 */
export function profitPercentIfWin(coefficient: number): number {
    if (!coefficient || coefficient <= 1) return 0;
    return (coefficient - 1) * 100;
}
