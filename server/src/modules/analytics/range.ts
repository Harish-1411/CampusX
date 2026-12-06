import { z } from 'zod';
import { ANALYTICS_DEFAULT_RANGE_DAYS, ANALYTICS_MAX_RANGE_DAYS, GRANULARITIES, type Granularity } from '@campusx/shared';
import { Errors } from '../../utils/errors';

const DAY_MS = 86_400_000;

/** A calendar day `YYYY-MM-DD` that really exists (2026-02-30 is rejected). */
export const dayString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((s) => { const d = new Date(`${s}T00:00:00.000Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s; }, 'Not a real calendar date');

export const dayToDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * The analysed window. Days are UTC calendar days and BOTH ends are inclusive for the caller (`to=2026-11-30` includes everything
 * up to 23:59:59.999 UTC on the 30th). Internally the window is half-open: `from <= t < to`, where `to` is midnight after the last day.
 */
export interface Range { from: Date; to: Date; fromDay: string; toDay: string; days: number }

export function resolveRange(q: { from?: string; to?: string }, now = new Date()): Range {
  const today = startOfUtcDay(now);
  let toDate = q.to ? dayToDate(q.to) : today;
  let fromDate = q.from ? dayToDate(q.from) : new Date(toDate.getTime() - (ANALYTICS_DEFAULT_RANGE_DAYS - 1) * DAY_MS);
  if (q.from && !q.to) toDate = today;
  if (fromDate > toDate) throw Errors.validation([{ path: 'from', message: '“From” must be on or before “To”' }]);
  const days = Math.round((toDate.getTime() - fromDate.getTime()) / DAY_MS) + 1;
  if (days > ANALYTICS_MAX_RANGE_DAYS) throw Errors.validation([{ path: 'to', message: `Choose a range of at most ${ANALYTICS_MAX_RANGE_DAYS} days` }]);
  return { from: fromDate, to: new Date(toDate.getTime() + DAY_MS), fromDay: isoDay(fromDate), toDay: isoDay(toDate), days };
}

/** The equally long window immediately before `r`, for period-over-period comparison. */
export function previousRange(r: Range): Range {
  const from = new Date(r.from.getTime() - r.days * DAY_MS);
  return { from, to: r.from, fromDay: isoDay(from), toDay: isoDay(new Date(r.from.getTime() - DAY_MS)), days: r.days };
}

export const autoGranularity = (days: number): Granularity => (days <= 62 ? 'day' : days <= 200 ? 'week' : 'month');
export const granularitySchema = z.enum(GRANULARITIES);

/** Start-of-bucket day strings covering the range (UTC; weeks start on Monday). Empty buckets are kept so charts show zeros, not gaps. */
export function buildBuckets(r: Range, g: Granularity): string[] {
  const out: string[] = [];
  let cur = new Date(r.from);
  if (g === 'week') cur = new Date(cur.getTime() - ((cur.getUTCDay() + 6) % 7) * DAY_MS);
  if (g === 'month') cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), 1));
  while (cur < r.to) {
    out.push(isoDay(cur));
    cur = g === 'day' ? new Date(cur.getTime() + DAY_MS) : g === 'week' ? new Date(cur.getTime() + 7 * DAY_MS) : new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
  }
  return out;
}

/** Mongo expression truncating `field` to the start of its bucket (UTC). */
export const bucketExpr = (field: string, g: Granularity) => ({
  $dateToString: { format: '%Y-%m-%d', date: { $dateTrunc: { date: `$${field}`, unit: g, timezone: 'UTC', ...(g === 'week' ? { startOfWeek: 'monday' } : {}) } } },
});

export const inRange = (r: Range) => ({ $gte: r.from, $lt: r.to });

/** Spreads grouped rows (each with `_id` = bucket label) over every bucket; missing buckets become zeros. */
export function fillSeries<K extends string>(buckets: string[], rows: any[], keys: readonly K[]): ({ bucket: string } & Record<K, number>)[] {
  const byBucket = new Map(rows.map((r) => [r._id as string, r]));
  return buckets.map((bucket) => {
    const r = byBucket.get(bucket);
    return { bucket, ...Object.fromEntries(keys.map((k) => [k, Number(r?.[k] ?? 0)])) } as { bucket: string } & Record<K, number>;
  });
}
