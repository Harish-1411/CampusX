import { rate, type Granularity } from '@campusx/shared';
import { Event, Registration } from '../../models';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, eventIdFilter, eventMatch, studentDeptStages, type Scope } from './scope';

/** Statuses in which seats exist, so capacity utilisation is meaningful. Drafts, rejected and cancelled events are excluded. */
export const SEATED_STATUSES = ['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'];
const MILESTONES = ['published', 'completed', 'cancelled'] as const;

/** First time each event reached a milestone status inside the range (an event counts once per milestone). */
function milestoneStages(scope: Scope, range: Range) {
  return [
    { $match: { ...eventMatch(scope), 'statusHistory.at': inRange(range) } },
    { $unwind: '$statusHistory' },
    { $match: { 'statusHistory.at': inRange(range), 'statusHistory.to': { $in: [...MILESTONES] } } },
    { $group: { _id: { e: '$_id', to: '$statusHistory.to' }, at: { $min: '$statusHistory.at' } } },
  ];
}

async function registrationMatch(scope: Scope, range: Range) {
  return { ...collegeFilter(scope), ...(await eventIdFilter(scope)), registeredAt: inRange(range) };
}

export async function eventTotals(scope: Scope, range: Range) {
  const regMatch = await registrationMatch(scope, range);
  const [created, milestones, regs, seated, statusMix, categoryMix] = await Promise.all([
    Event.countDocuments({ ...eventMatch(scope), createdAt: inRange(range) }),
    Event.aggregate([...milestoneStages(scope, range), { $group: { _id: '$_id.to', n: { $sum: 1 } } }]),
    Registration.aggregate([{ $match: regMatch }, ...studentDeptStages(scope), { $group: { _id: '$status', n: { $sum: 1 } } }]),
    // Capacity is a property of events held in the period; events without a capacity are counted separately, never as "0 of 0".
    Event.aggregate([
      { $match: { ...eventMatch(scope), startAt: inRange(range), status: { $in: SEATED_STATUSES } } },
      { $group: { _id: null, events: { $sum: 1 }, withCapacity: { $sum: { $cond: [{ $gt: ['$capacity', 0] }, 1, 0] } }, capacity: { $sum: { $ifNull: ['$capacity', 0] } }, seatsTaken: { $sum: { $cond: [{ $gt: ['$capacity', 0] }, { $min: ['$confirmedCount', '$capacity'] }, 0] } }, waitlisted: { $sum: '$waitlistCount' } } },
    ]),
    Event.aggregate([{ $match: { ...eventMatch(scope), createdAt: inRange(range) } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Event.aggregate([{ $match: { ...eventMatch(scope), createdAt: inRange(range) } }, { $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
  ]);
  const m = Object.fromEntries(milestones.map((r) => [r._id, r.n])) as Record<string, number>;
  const byStatus = Object.fromEntries(regs.map((r) => [r._id, r.n])) as Record<string, number>;
  const s = seated[0] ?? { events: 0, withCapacity: 0, capacity: 0, seatsTaken: 0, waitlisted: 0 };
  const registrationsTotal = Object.values(byStatus).reduce((a, b) => a + b, 0);
  return {
    created, published: m.published ?? 0, completed: m.completed ?? 0, cancelled: m.cancelled ?? 0,
    registrations: { total: registrationsTotal, confirmed: byStatus.confirmed ?? 0, waitlisted: byStatus.waitlisted ?? 0, cancelled: byStatus.cancelled ?? 0, rejected: byStatus.rejected ?? 0 },
    capacity: {
      eventsHeld: s.events, eventsWithCapacity: s.withCapacity, eventsWithoutCapacity: s.events - s.withCapacity,
      seats: s.capacity, seatsTaken: s.seatsTaken, utilizationPercent: rate(s.seatsTaken, s.capacity), waitlisted: s.waitlisted,
    },
    byStatus: statusMix.map((r) => ({ key: r._id as string, count: r.n as number })),
    byCategory: categoryMix.map((r) => ({ key: r._id as string, count: r.n as number })),
  };
}

export async function eventTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const regMatch = await registrationMatch(scope, range);
  const [created, milestones, regs] = await Promise.all([
    Event.aggregate([{ $match: { ...eventMatch(scope), createdAt: inRange(range) } }, { $group: { _id: bucketExpr('createdAt', g), created: { $sum: 1 } } }]),
    Event.aggregate([...milestoneStages(scope, range), { $group: { _id: { b: bucketExpr('at', g), to: '$_id.to' }, n: { $sum: 1 } } }]),
    Registration.aggregate([{ $match: regMatch }, ...studentDeptStages(scope), { $group: { _id: bucketExpr('registeredAt', g), registrations: { $sum: 1 }, confirmed: { $sum: { $cond: [{ $eq: ['$status', 'confirmed'] }, 1, 0] } } } }]),
  ]);
  const ms = (to: string) => milestones.filter((r) => r._id.to === to).map((r) => ({ _id: r._id.b, n: r.n }));
  const merge = (label: string) => new Map(ms(label).map((r) => [r._id, r.n]));
  const [pub, comp, canc] = [merge('published'), merge('completed'), merge('cancelled')];
  const base = fillSeries(buckets, created, ['created'] as const);
  const regSeries = fillSeries(buckets, regs, ['registrations', 'confirmed'] as const);
  return base.map((row, i) => ({ ...row, published: pub.get(row.bucket) ?? 0, completed: comp.get(row.bucket) ?? 0, cancelled: canc.get(row.bucket) ?? 0, registrations: regSeries[i]!.registrations, confirmed: regSeries[i]!.confirmed }));
}
