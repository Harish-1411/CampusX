import { rate, type Granularity } from '@campusx/shared';
import { Certificate, Event } from '../../models';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, eventIdFilter, studentDeptStages, type Scope } from './scope';

const base = async (scope: Scope) => ({ ...collegeFilter(scope), ...(await eventIdFilter(scope)) });

export async function certificateTotals(scope: Scope, range: Range) {
  const m = await base(scope);
  const [issued, revoked, valid, byType, issuedNowRevoked, recipients, topEvents] = await Promise.all([
    Certificate.aggregate([{ $match: { ...m, issuedAt: inRange(range) } }, ...studentDeptStages(scope), { $count: 'n' }]),
    Certificate.aggregate([{ $match: { ...m, revokedAt: inRange(range) } }, ...studentDeptStages(scope), { $count: 'n' }]),
    Certificate.aggregate([{ $match: { ...m, status: 'valid' } }, ...studentDeptStages(scope), { $count: 'n' }]),
    Certificate.aggregate([{ $match: { ...m, issuedAt: inRange(range) } }, ...studentDeptStages(scope), { $group: { _id: '$type', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    Certificate.aggregate([{ $match: { ...m, issuedAt: inRange(range), status: 'revoked' } }, ...studentDeptStages(scope), { $count: 'n' }]),
    Certificate.aggregate([{ $match: { ...m, issuedAt: inRange(range) } }, ...studentDeptStages(scope), { $group: { _id: '$userId' } }, { $count: 'n' }]),
    // Event titles are only listed for a single-college view; the platform view never names another college's events.
    scope.collegeId
      ? Certificate.aggregate([{ $match: { ...m, issuedAt: inRange(range) } }, ...studentDeptStages(scope), { $group: { _id: '$eventId', issued: { $sum: 1 } } }, { $sort: { issued: -1, _id: 1 } }, { $limit: 8 }])
      : Promise.resolve([]),
  ]);
  const titles = new Map((await Event.find({ _id: { $in: (topEvents as any[]).map((r) => r._id) }, ...collegeFilter(scope) }).select('title').lean()).map((e) => [String(e._id), e.title]));
  const issuedN = issued[0]?.n ?? 0;
  return {
    issued: issuedN, revoked: revoked[0]?.n ?? 0, validNow: valid[0]?.n ?? 0, recipients: recipients[0]?.n ?? 0,
    /** Of the certificates issued in the range, the share that has been revoked since. */
    revocationRate: rate(issuedNowRevoked[0]?.n ?? 0, issuedN),
    byType: byType.map((r) => ({ key: r._id as string, count: r.n as number })),
    topEvents: (topEvents as any[]).map((r) => ({ eventId: String(r._id), title: titles.get(String(r._id)) ?? 'Event', issued: r.issued as number })),
  };
}

export async function certificateTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const m = await base(scope);
  const [issued, revoked] = await Promise.all([
    Certificate.aggregate([{ $match: { ...m, issuedAt: inRange(range) } }, ...studentDeptStages(scope), { $group: { _id: bucketExpr('issuedAt', g), issued: { $sum: 1 } } }]),
    Certificate.aggregate([{ $match: { ...m, revokedAt: inRange(range) } }, ...studentDeptStages(scope), { $group: { _id: bucketExpr('revokedAt', g), revoked: { $sum: 1 } } }]),
  ]);
  const a = fillSeries(buckets, issued, ['issued'] as const), b = fillSeries(buckets, revoked, ['revoked'] as const);
  return a.map((row, i) => ({ ...row, revoked: b[i]!.revoked }));
}
