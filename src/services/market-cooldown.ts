/** Per-account market entry cooldown (in-memory; resets on process restart). */
const lastEntryByKey = new Map<string, number>();

function key(accountId: string, conditionId: string): string {
    return `${accountId}:${conditionId.toLowerCase()}`;
}

export function isMarketOnCooldown(accountId: string, conditionId: string | undefined, cooldownMs: number): boolean {
    if (!conditionId || cooldownMs <= 0) return false;
    const last = lastEntryByKey.get(key(accountId, conditionId));
    if (!last) return false;
    return Date.now() - last < cooldownMs;
}

export function markMarketEntered(accountId: string, conditionId: string | undefined): void {
    if (!conditionId) return;
    lastEntryByKey.set(key(accountId, conditionId), Date.now());
}

export function clearMarketCooldown(accountId: string, conditionId: string): void {
    lastEntryByKey.delete(key(accountId, conditionId));
}
