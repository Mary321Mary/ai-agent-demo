export function computeFallbackBudgetMs(
  startedAt: number,
  now: number,
  routeMaxDurationSec: number,
  safetyBufferMs = 2000,
  minBudgetMs = 5000,
): number {
  const elapsed = Math.max(0, now - startedAt);
  const hardBudgetMs = routeMaxDurationSec * 1000 - safetyBufferMs;
  return Math.max(minBudgetMs, hardBudgetMs - elapsed);
}
