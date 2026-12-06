import { env } from '../../config/env';

/**
 * A tiny in-memory TTL cache so that a dashboard refreshing (or several admins looking at the same numbers) does not re-run the
 * same aggregations. Keys always contain the resolved scope, so one tenant can never be served another tenant's numbers.
 * Analytics are read-only; the worst effect of the cache is numbers that are up to ANALYTICS_CACHE_SECONDS old.
 */
const store = new Map<string, { at: number; value: unknown }>();
const MAX_ENTRIES = 300;
let ttlMs = env.ANALYTICS_CACHE_SECONDS * 1000;

export const setAnalyticsCacheTtl = (seconds: number) => { ttlMs = seconds * 1000; store.clear(); };
export const clearAnalyticsCache = () => store.clear();

export async function memo<T>(key: string, compute: () => Promise<T>): Promise<T> {
  if (ttlMs <= 0) return compute();
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await compute();
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
  store.set(key, { at: Date.now(), value });
  return value;
}
