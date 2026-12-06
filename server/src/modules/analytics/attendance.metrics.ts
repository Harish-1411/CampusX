import { rate, type Granularity } from '@campusx/shared';
import { AttendanceRecord, Event } from '../../models';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, eventIdFilter, eventMatch, studentDeptStages, type Scope } from './scope';

/** Events that can have attendance: they have started, were not cancelled or left in draft/approval, and attendance is switched on. */
const HELD_STATUSES = ['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'];
const ATTENDED = ['present', 'late'];

/**
 * One row per event held in the range, with confirmed registrations, distinct attendees, late attendees and excused-only students,
 * all computed in the database (students are distinct per event even when an event has several sessions).
 * Attendance only counts students who hold a CONFIRMED registration, so attended can never exceed registered.
 */
function perEventStages(scope: Scope, range: Range, now: Date) {
  const attended = { $in: ['$status', ATTENDED] };
  return [
    // The department filter here means the STUDENT's department (applied to registrations and records below), not the organising one.
    { $match: { ...eventMatch(scope, { organisingDepartment: false }), startAt: { $gte: range.from, $lt: new Date(Math.min(+range.to, +now + 1)) }, status: { $in: HELD_STATUSES }, 'attendance.enabled': { $ne: false } } },
    { $project: { title: 1, startAt: 1, endAt: 1, category: 1, status: 1, collegeId: 1 } },
    { $lookup: { from: 'registrations', localField: '_id', foreignField: 'eventId', pipeline: [{ $match: { status: 'confirmed' } }, ...studentDeptStages(scope), { $count: 'n' }], as: 'reg' } },
    {
      $lookup: {
        from: 'attendancerecords', localField: '_id', foreignField: 'eventId',
        pipeline: [
          { $lookup: { from: 'registrations', localField: 'registrationId', foreignField: '_id', pipeline: [{ $match: { status: 'confirmed' } }, { $project: { _id: 1 } }], as: '_cr' } },
          { $match: { '_cr.0': { $exists: true } } },
          ...studentDeptStages(scope),
          { $group: { _id: '$userId', attended: { $max: { $cond: [attended, 1, 0] } }, late: { $max: { $cond: [{ $and: [attended, { $eq: ['$isLate', true] }] }, 1, 0] } }, excused: { $max: { $cond: [{ $eq: ['$status', 'excused'] }, 1, 0] } } } },
          { $group: { _id: null, attended: { $sum: '$attended' }, late: { $sum: '$late' }, excusedOnly: { $sum: { $cond: [{ $and: [{ $eq: ['$attended', 0] }, { $eq: ['$excused', 1] }] }, 1, 0] } } } },
        ],
        as: 'att',
      },
    },
    {
      $addFields: {
        registered: { $ifNull: [{ $arrayElemAt: ['$reg.n', 0] }, 0] }, attended: { $ifNull: [{ $arrayElemAt: ['$att.attended', 0] }, 0] },
        late: { $ifNull: [{ $arrayElemAt: ['$att.late', 0] }, 0] }, excusedOnly: { $ifNull: [{ $arrayElemAt: ['$att.excusedOnly', 0] }, 0] },
        ended: { $lt: ['$endAt', now] },
      },
    },
    { $project: { reg: 0, att: 0 } },
  ];
}

export async function attendanceTotals(scope: Scope, range: Range, now = new Date()) {
  const rows = await Event.aggregate([
    ...perEventStages(scope, range, now),
    { $group: { _id: '$ended', events: { $sum: 1 }, registered: { $sum: '$registered' }, attended: { $sum: '$attended' }, late: { $sum: '$late' }, excused: { $sum: '$excusedOnly' } } },
  ]);
  const get = (ended: boolean) => rows.find((r) => r._id === ended) ?? { events: 0, registered: 0, attended: 0, late: 0, excused: 0 };
  const done = get(true), live = get(false);
  const attendedAll = done.attended + live.attended;
  const absent = Math.max(0, done.registered - done.attended - done.excused);
  const pending = Math.max(0, live.registered - live.attended - live.excused);
  return {
    eventsHeld: done.events + live.events, eventsEnded: done.events, eventsInProgress: live.events,
    registered: done.registered + live.registered, checkedIn: attendedAll, late: done.late + live.late, excused: done.excused + live.excused,
    /** Missing check-ins only count as absent once the event has ended. */
    absent, pending,
    /** Attended ÷ (registered − excused), over events that have ENDED; null when there is nothing to divide by. */
    attendanceRate: rate(done.attended, done.registered - done.excused),
    lateRate: rate(done.late + live.late, attendedAll),
  };
}

/** Per-event attendance (drill-down + export). Sorted newest first. */
export async function attendanceByEvent(scope: Scope, range: Range, opts: { skip: number; limit: number }, now = new Date()) {
  const [res] = await Event.aggregate([
    ...perEventStages(scope, range, now),
    { $sort: { startAt: -1, _id: 1 } },
    { $facet: { items: [{ $skip: opts.skip }, { $limit: opts.limit }], total: [{ $count: 'n' }] } },
  ]);
  const items = (res?.items ?? []).map((e: any) => {
    const absent = e.ended ? Math.max(0, e.registered - e.attended - e.excusedOnly) : null;
    return {
      eventId: String(e._id), title: e.title as string, category: e.category as string, status: e.status as string, startAt: e.startAt as Date, ended: e.ended as boolean,
      registered: e.registered as number, checkedIn: e.attended as number, late: e.late as number, excused: e.excusedOnly as number, absent,
      attendanceRate: e.ended ? rate(e.attended, e.registered - e.excusedOnly) : null,
    };
  });
  return { items, total: (res?.total?.[0]?.n ?? 0) as number };
}

/** Check-ins (one per student per session) by the time they happened. Independent of when the event started. */
export async function attendanceTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const rows = await AttendanceRecord.aggregate([
    { $match: { ...collegeFilter(scope), ...(await eventIdFilter(scope)), status: { $in: ATTENDED }, checkedInAt: inRange(range) } },
    ...studentDeptStages(scope),
    { $group: { _id: bucketExpr('checkedInAt', g), checkIns: { $sum: 1 }, late: { $sum: { $cond: [{ $eq: ['$isLate', true] }, 1, 0] } } } },
  ]);
  return fillSeries(buckets, rows, ['checkIns', 'late'] as const);
}
