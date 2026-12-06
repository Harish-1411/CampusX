import { env } from '../config/env';
import { AttendanceRecord, College, Department, Event, EventSession, Registration, User } from '../models';
import { hashPassword } from '../utils/password';

export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'CampusX@Demo2026';

interface DemoAccount {
  role: string;
  email: string;
  college: string;
  note?: string;
}
export const demoAccounts: DemoAccount[] = [];

/**
 * Development-only demo data. Idempotent (safe to run repeatedly) and refuses to run in production.
 * Demo accounts exist ONLY because this script creates them.
 */
export async function seedDemoData(): Promise<void> {
  if (env.isProd) throw new Error('Demo seeding is disabled in production');
  demoAccounts.length = 0;
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  const upsertUser = async (data: { name: string; email: string; role: string; status?: string; collegeId?: any; departmentId?: any }) => {
    const existing = await User.findOne({ email: data.email });
    if (existing) return existing;
    return User.create({ status: 'active', ...data, passwordHash });
  };

  // --- platform admin -------------------------------------------------
  await upsertUser({ name: 'Platform Admin', email: 'superadmin@campusx.example', role: 'super_admin' });
  demoAccounts.push({ role: 'Super Admin', email: 'superadmin@campusx.example', college: '— (platform)' });

  const colleges = [
    { name: 'Vaigai Institute of Technology', code: 'VAIGAI', city: 'Madurai', slug: 'vaigai', status: 'active', depts: [['Computer Science & Engineering', 'CSE'], ['Electronics & Communication', 'ECE'], ['AI & Data Science', 'AIDS']], students: 3 },
    { name: 'Kaveri College of Engineering', code: 'KAVERI', city: 'Tiruchirappalli', slug: 'kaveri', status: 'active', depts: [['Computer Science & Engineering', 'CSE'], ['Mechanical Engineering', 'MECH']], students: 2 },
    { name: 'Pandian University of Applied Sciences', code: 'PANDIAN', city: 'Madurai', slug: 'pandian', status: 'pending', depts: [], students: 0 },
  ];

  for (const c of colleges) {
    let college = await College.findOne({ code: c.code });
    if (!college) {
      college = await College.create({
        name: c.name,
        code: c.code,
        type: 'engineering',
        status: c.status,
        address: { city: c.city, state: 'Tamil Nadu', country: 'India' },
        contactEmail: `office@${c.slug}.example`,
        signatoryName: `Principal, ${c.name}`,
        signatoryTitle: 'Principal',
      });
    }
    const pending = c.status === 'pending';
    const admin = await upsertUser({ name: `${c.code} Admin`, email: `admin.${c.slug}@campusx.example`, role: 'college_admin', status: pending ? 'pending_approval' : 'active', collegeId: college._id });
    if (!college.adminUserId) {
      college.adminUserId = admin._id;
      await college.save();
    }
    demoAccounts.push({ role: 'College Admin', email: admin.email, college: c.name, note: pending ? 'cannot sign in until the college is approved' : undefined });
    if (pending) continue;

    const deptDocs: any[] = [];
    for (const [name, code] of c.depts) {
      const dept: any = (await Department.findOne({ collegeId: college._id, code })) ?? (await Department.create({ collegeId: college._id, name, code, hodUserId: deptDocs.length === 0 ? admin._id : null }));
      deptDocs.push(dept);
    }

    const organizer = await upsertUser({ name: `${c.code} Organizer`, email: `organizer.${c.slug}@campusx.example`, role: 'organizer', collegeId: college._id, departmentId: deptDocs[0]?._id });
    const judge = await upsertUser({ name: `${c.code} Judge`, email: `judge.${c.slug}@campusx.example`, role: 'judge', collegeId: college._id, departmentId: deptDocs[0]?._id });
    demoAccounts.push({ role: 'Organizer', email: organizer.email, college: c.name }, { role: 'Judge', email: judge.email, college: c.name });
    for (let i = 1; i <= c.students; i++) {
      const s = await upsertUser({ name: `${c.code} Student ${i}`, email: `student${i}.${c.slug}@campusx.example`, role: 'student', collegeId: college._id, departmentId: deptDocs[(i - 1) % deptDocs.length]?._id });
      if (i === 1) demoAccounts.push({ role: 'Student', email: s.email, college: c.name });
    }
  }

  await seedDemoEvents();
  await seedAttendanceDemo();
  await upsertUser({ name: 'External Student', email: 'student.external@campusx.example', role: 'student' });
  demoAccounts.push({ role: 'Student (external)', email: 'student.external@campusx.example', college: '— (no college)' });
}

export function printDemoAccounts(): void {
  const pad = (s: string, n: number) => s.padEnd(n);
  console.log('\n┌─ DEMO ACCOUNTS (development seed only) ────────────────────────────────────');
  console.log(`│ Password for every account: ${DEMO_PASSWORD}`);
  console.log('│');
  for (const a of demoAccounts) {
    console.log(`│ ${pad(a.role, 20)} ${pad(a.email, 38)} ${a.college}${a.note ? `  (${a.note})` : ''}`);
  }
  console.log('└────────────────────────────────────────────────────────────────────────────\n');
}

const DAY = 86_400_000;

/** Development-only sample events covering every lifecycle state, so the UI can be explored immediately. */
async function seedDemoEvents(): Promise<void> {
  const make = async (collegeCode: string, slug: string, o: Record<string, unknown>) => {
    if (await Event.exists({ slug })) return;
    const college = await College.findOne({ code: collegeCode });
    const organizer = await User.findOne({ email: `organizer.${collegeCode.toLowerCase()}@campusx.example` });
    if (!college || !organizer) return;
    const now = Date.now();
    const start = now + ((o.startInDays as number) ?? 14) * DAY;
    await Event.create({
      collegeId: college._id, createdBy: organizer._id, organizerIds: [organizer._id], slug, visibility: 'public', mode: 'offline',
      venue: { name: 'Main Auditorium', address: `${college.name} campus` }, participationType: 'individual',
      startAt: new Date(start), endAt: new Date(start + 6 * 3_600_000),
      registrationOpensAt: new Date(now - DAY), registrationClosesAt: new Date(start - 2 * DAY),
      statusHistory: [{ from: null, to: 'draft', by: organizer._id, at: new Date() }],
      ...o,
    });
  };
  await make('VAIGAI', 'demo-codesprint-hackathon', { title: 'CodeSprint 24-hour Hackathon', category: 'hackathon', status: 'registration_open', description: 'Build something useful in 24 hours with a team of up to four. Mentors, food and prizes included. Open to students of any college.', participationType: 'team', teamSize: { min: 2, max: 4 }, capacity: 40, allowExternalColleges: true, tags: ['coding', 'teams', 'prizes'], startInDays: 14 });
  await make('VAIGAI', 'demo-cloud-security-workshop', { title: 'Cloud Security Workshop', category: 'cybersecurity', status: 'registration_open', description: 'A hands-on workshop on securing cloud workloads. Only three seats, so try the waitlist!', capacity: 3, allowExternalColleges: true, tags: ['security', 'cloud'], startInDays: 9 });
  await make('VAIGAI', 'demo-ai-paper-presentation', { title: 'AI & ML Paper Presentation', category: 'paper_presentation', status: 'published', description: 'Present your research on machine learning to a panel of faculty. Registration opens soon.', mode: 'hybrid', meetingUrl: 'https://meet.example/ai-papers', capacity: 60, allowExternalColleges: true, tags: ['ai', 'research'], startInDays: 25 });
  await make('VAIGAI', 'demo-embedded-symposium', { title: 'Embedded Systems Symposium', category: 'symposium', status: 'pending_approval', description: 'A one-day symposium on embedded systems and IoT. Waiting for the college admin to approve.', capacity: 120, tags: ['iot'], startInDays: 30 });
  await make('VAIGAI', 'demo-uiux-sprint', { title: 'UI/UX Design Sprint', category: 'ui_ux', status: 'draft', description: 'A draft event: edit it, then submit it for approval.', startInDays: 40 });
  await make('VAIGAI', 'demo-alumni-talk', { title: 'Alumni Innovation Talk (Vaigai only)', category: 'webinar', status: 'registration_open', visibility: 'private', mode: 'online', venue: undefined, meetingUrl: 'https://meet.example/alumni', description: 'A private session for Vaigai students: only your own college can see and join it.', tags: ['alumni'], startInDays: 6 });
  await make('VAIGAI', 'demo-annual-symposium-2025', { title: 'Annual Tech Symposium (past)', category: 'symposium', status: 'completed', description: 'A past event, visible when you filter by "Past events".', startInDays: -40, registrationOpensAt: new Date(Date.now() - 60 * DAY), registrationClosesAt: new Date(Date.now() - 45 * DAY) });
  await make('KAVERI', 'demo-robotics-expo', { title: 'Kaveri Robotics Expo', category: 'exhibition', status: 'registration_open', description: 'Showcase your robot to students and industry guests from across the region.', participationType: 'team', teamSize: { min: 1, max: 3 }, capacity: 30, allowExternalColleges: true, tags: ['robotics', 'exhibition'], startInDays: 20 });
  await make('KAVERI', 'demo-mech-design-contest', { title: 'Mechanical Design Contest (Kaveri only)', category: 'innovation', status: 'registration_open', description: 'Only for Kaveri students: design a mechanism that solves an everyday problem.', capacity: 50, tags: ['mechanical'], startInDays: 12 });
}

/**
 * Slice 4 demo: one event that is "ongoing right now" with two sessions, registered students from two colleges and one
 * person already checked in, so the attendance dashboard, scanner and QR pass can be tried immediately.
 * Students open their own pass from "My registrations" (it is created on first view).
 */
async function seedAttendanceDemo(): Promise<void> {
  const slug = 'demo-tech-day-live';
  if (await Event.exists({ slug })) return;
  const college = await College.findOne({ code: 'VAIGAI' });
  const organizer = await User.findOne({ email: 'organizer.vaigai@campusx.example' });
  if (!college || !organizer) return;
  const now = Date.now();
  const start = new Date(now - 20 * 60_000), end = new Date(now + 6 * 3_600_000);
  const event = await Event.create({
    collegeId: college._id, createdBy: organizer._id, organizerIds: [organizer._id], slug, title: 'Vaigai Tech Day (live now)', category: 'symposium', status: 'ongoing',
    description: 'A demo event that is running right now, so you can try QR passes, the scanner and the live attendance dashboard.', visibility: 'public', mode: 'offline',
    venue: { name: 'Main Auditorium', address: `${college.name} campus` }, participationType: 'individual', capacity: 100, allowExternalColleges: true, tags: ['demo', 'attendance'],
    startAt: start, endAt: end, registrationOpensAt: new Date(now - 3 * DAY), registrationClosesAt: new Date(now - 60 * 60_000),
    statusHistory: [{ from: null, to: 'draft', by: organizer._id, at: new Date() }],
  });
  const [morning] = await EventSession.create([
    { collegeId: college._id, eventId: event._id, title: 'Opening keynote', startAt: start, endAt: new Date(now + 90 * 60_000), dayNumber: 1, createdBy: organizer._id },
    { collegeId: college._id, eventId: event._id, title: 'Project showcase', startAt: new Date(now + 2 * 3_600_000), endAt: end, dayNumber: 1, createdBy: organizer._id },
  ]);
  const students = await User.find({ role: 'student', status: 'active' }).limit(5);
  const regs = await Registration.create(students.map((u) => ({ collegeId: college._id, eventId: event._id, userId: u._id, participantCollegeId: u.collegeId ?? null, status: 'confirmed' })));
  await Event.updateOne({ _id: event._id }, { $set: { confirmedCount: regs.length } });
  if (regs[0] && morning) {
    await AttendanceRecord.create({ collegeId: college._id, eventId: event._id, sessionId: morning._id, userId: regs[0].userId, registrationId: regs[0]._id, status: 'present', method: 'manual', checkedInAt: new Date(now - 10 * 60_000), scannedBy: organizer._id, manuallyUpdated: true, participantCollegeId: regs[0].participantCollegeId ?? null, corrections: [{ at: new Date(), by: organizer._id, reason: 'Demo record created by the seed script', action: 'manual_check_in' }] });
  }
  console.log('[seed] Attendance demo event ready: "Vaigai Tech Day (live now)" (organizer.vaigai@campusx.example)');
}
