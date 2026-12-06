import { rate, type Granularity } from '@campusx/shared';
import { Department, Registration, User } from '../../models';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, eventIdFilter, studentDeptStages, type Scope } from './scope';

const ATTENDED = ['present', 'late'];

/** User-activity stream: one `{ u, t }` row per registration made or check-in in the range. Used for distinct-student counting. */
async function activityStages(scope: Scope, range: Range) {
  const ev = await eventIdFilter(scope);
  return [
    { $match: { ...collegeFilter(scope), ...ev, status: { $in: ['confirmed', 'waitlisted'] }, registeredAt: inRange(range) } },
    ...studentDeptStages(scope),
    { $project: { _id: 0, u: '$userId', t: '$registeredAt', pc: '$participantCollegeId', ev: '$eventId' } },
    {
      $unionWith: {
        coll: 'attendancerecords',
        pipeline: [
          { $match: { ...collegeFilter(scope), ...ev, status: { $in: ATTENDED }, checkedInAt: inRange(range) } },
          ...studentDeptStages(scope),
          { $project: { _id: 0, u: '$userId', t: '$checkedInAt', pc: '$participantCollegeId', ev: '$eventId' } },
        ],
      },
    },
  ];
}

const studentMatch = (scope: Scope) => ({ role: 'student', status: { $in: ['active', 'suspended'] }, ...collegeFilter(scope), ...(scope.departmentId ? { departmentId: scope.departmentId } : {}) });

export async function studentTotals(scope: Scope, range: Range) {
  const stages = await activityStages(scope, range);
  const [totalStudents, newStudents, active, perUser, split] = await Promise.all([
    User.countDocuments(studentMatch(scope)),
    User.countDocuments({ role: 'student', ...collegeFilter(scope), ...(scope.departmentId ? { departmentId: scope.departmentId } : {}), createdAt: inRange(range) }),
    Registration.aggregate([...stages, { $group: { _id: '$u' } }, { $count: 'n' }]),
    // Repeat participation: students active in two or more DIFFERENT events in the range.
    Registration.aggregate([...stages, { $group: { _id: '$u', events: { $addToSet: '$ev' } } }, { $group: { _id: null, participants: { $sum: 1 }, repeat: { $sum: { $cond: [{ $gte: [{ $size: '$events' }, 2] }, 1, 0] } } } }]),
    // Where the active students come from: the college itself, other colleges, or independent students.
    scope.collegeId
      ? Registration.aggregate([
          ...stages, { $group: { _id: '$u' } },
          { $lookup: { from: 'users', localField: '_id', foreignField: '_id', pipeline: [{ $project: { collegeId: 1 } }], as: 'user' } }, { $unwind: '$user' },
          { $group: { _id: { $cond: [{ $eq: ['$user.collegeId', scope.collegeId] }, 'own', { $cond: [{ $eq: [{ $ifNull: ['$user.collegeId', null] }, null] }, 'indep', 'other'] }] }, n: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
  ]);
  const activeStudents = active[0]?.n ?? 0;
  const repeat = perUser[0]?.repeat ?? 0;
  const origin = { ownCollege: 0, otherColleges: 0, independent: 0 };
  for (const r of split as any[]) { if (r._id === 'own') origin.ownCollege += r.n; else if (r._id === 'indep') origin.independent += r.n; else origin.otherColleges += r.n; }
  const registrationsMade = (await Registration.aggregate([{ $match: { ...collegeFilter(scope), ...(await eventIdFilter(scope)), registeredAt: inRange(range), status: { $in: ['confirmed', 'waitlisted'] } } }, ...studentDeptStages(scope), { $count: 'n' }]))[0]?.n ?? 0;
  return {
    totalStudents, newStudents, activeParticipants: activeStudents,
    /** Share of the college's active students who took part (own students only; null for the platform view or an empty roster). */
    participationRate: scope.collegeId && !scope.eventId && !scope.category ? rate(origin.ownCollege, totalStudents) : null,
    repeatParticipants: repeat, repeatRate: rate(repeat, activeStudents),
    registrationsPerParticipant: activeStudents > 0 ? Math.round((registrationsMade / activeStudents) * 10) / 10 : null,
    origin: scope.collegeId ? origin : null,
  };
}

export async function studentTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const stages = await activityStages(scope, range);
  const ev = await eventIdFilter(scope);
  const [active, regs, joined] = await Promise.all([
    Registration.aggregate([...stages, { $group: { _id: { b: bucketExpr('t', g), u: '$u' } } }, { $group: { _id: '$_id.b', activeStudents: { $sum: 1 } } }]),
    Registration.aggregate([{ $match: { ...collegeFilter(scope), ...ev, registeredAt: inRange(range), status: { $in: ['confirmed', 'waitlisted'] } } }, ...studentDeptStages(scope), { $group: { _id: bucketExpr('registeredAt', g), registrations: { $sum: 1 } } }]),
    User.aggregate([{ $match: { role: 'student', ...collegeFilter(scope), ...(scope.departmentId ? { departmentId: scope.departmentId } : {}), createdAt: inRange(range) } }, { $group: { _id: bucketExpr('createdAt', g), newStudents: { $sum: 1 } } }]),
  ]);
  const a = fillSeries(buckets, active, ['activeStudents'] as const), r = fillSeries(buckets, regs, ['registrations'] as const), j = fillSeries(buckets, joined, ['newStudents'] as const);
  return a.map((row, i) => ({ ...row, registrations: r[i]!.registrations, newStudents: j[i]!.newStudents }));
}

/** Department view (single-college scope only, where department data exists). */
export async function studentsByDepartment(scope: Scope, range: Range) {
  if (!scope.collegeId || scope.departmentId) return null;
  const stages = await activityStages(scope, range);
  const [depts, roster, active] = await Promise.all([
    Department.find({ collegeId: scope.collegeId, isActive: true }).select('name code').sort({ name: 1 }).lean(),
    User.aggregate([{ $match: studentMatch(scope) }, { $group: { _id: '$departmentId', students: { $sum: 1 } } }]),
    Registration.aggregate([
      ...stages, { $group: { _id: '$u' } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', pipeline: [{ $match: { collegeId: scope.collegeId } }, { $project: { departmentId: 1 } }], as: 'user' } },
      { $unwind: '$user' }, { $group: { _id: '$user.departmentId', participants: { $sum: 1 } } },
    ]),
  ]);
  const students = new Map(roster.map((r) => [String(r._id ?? 'none'), r.students as number]));
  const participants = new Map(active.map((r) => [String(r._id ?? 'none'), r.participants as number]));
  const rows = [...depts.map((d) => ({ id: String(d._id), name: d.name, code: d.code })), { id: 'none', name: 'No department', code: '' }].map((d) => {
    const s = students.get(d.id) ?? 0, p = participants.get(d.id) ?? 0;
    return { departmentId: d.id === 'none' ? null : d.id, name: d.name, students: s, participants: p, participationRate: rate(p, s) };
  });
  return rows.filter((r) => r.students > 0 || r.participants > 0);
}
