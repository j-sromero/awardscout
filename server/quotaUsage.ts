import type { QuotaState } from './seatsClient.ts';

/** Account-wide usage from the latest reported quota, not just this app's calls. */
export function quotaUsage(q: Pick<QuotaState, 'limit' | 'remaining'> | null | undefined): { used: number; limit: number; percent: number } | null {
  const limit = q?.limit, remaining = q?.remaining;
  if (limit == null || remaining == null || !Number.isFinite(limit) || !Number.isFinite(remaining) ||
      limit <= 0 || remaining < 0 || remaining > limit) return null;
  const used = limit - remaining;
  return { used, limit, percent: used / limit * 100 };
}
