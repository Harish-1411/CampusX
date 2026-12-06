import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { AuditLog, College } from '../src/models';
import { at, bearer, certificate, checkIn, get, makeSuperAdmin, makeTenant, makeUser, pastEvent, registrant, send, API, app } from './slice8.helpers';
import request from 'supertest';

const MAR = 'from=2026-03-01&to=2026-03-31';
const csv = (token: string, qs: string) => request(app).get(`${API}/reports/export?${qs}`).set(bearer(token)).buffer(true).parse((r, cb) => { let d = ''; r.setEncoding('utf8'); r.on('data', (c) => (d += c)); r.on('end', () => cb(null, d)); }).then((r) => Object.assign(r, { text: typeof r.body === 'string' ? r.body : '' }));
const lines = (body: string) => body.replace(/^\uFEFF/, '').trim().split('\r\n');
const originalCap = env.EXPORT_MAX_ROWS;
afterEach(() => { (env as any).EXPORT_MAX_ROWS = originalCap; });

describe('CSV exports', () => {
  it('download as UTF-8 CSV with a BOM, an attachment filename and row headers, and equal what the dashboard shows', async () => {
    const t = await makeTenant(); const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'));
    for (const d of ['2026-03-02', '2026-03-02', '2026-03-05']) await registrant(t, ev, at(`${d}T00:00:00Z`));
    const res = await csv(t.t.admin, `type=events_trend&${MAR}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/); expect(res.headers['content-disposition']).toMatch(/attachment; filename="events-trend_2026-03-01_to_2026-03-31\.csv"/);
    expect(res.headers['x-export-rows']).toBe('31'); expect(res.headers['x-export-truncated']).toBe('false');
    expect(res.text.startsWith('\uFEFF')).toBe(true);
    const rows = lines(res.text); expect(rows[0]).toContain('Registrations made'); expect(rows).toHaveLength(32);
    const col = rows[0]!.split(',').indexOf('Registrations made');
    const sum = rows.slice(1).reduce((a, r) => a + Number(r.split(',')[col]), 0);
    const dash = (await get(t.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals.registrations.total;
    expect(sum).toBe(dash); expect(sum).toBe(3);
  });

  it('applies the same filters and tenant scope as the dashboard', async () => {
    const a = await makeTenant(), b = await makeTenant();
    const evA = await pastEvent(a, at('2026-03-10T09:00:00Z'), { title: 'Alpha Open' }), evB = await pastEvent(b, at('2026-03-11T09:00:00Z'), { title: 'Beta Closed' });
    const x = await registrant(a, evA, at('2026-03-02T00:00:00Z')); await checkIn(evA, x, at('2026-03-10T09:05:00Z')); await registrant(b, evB, at('2026-03-02T00:00:00Z'));
    const own = await csv(a.t.admin, `type=events_table&${MAR}`);
    expect(own.text).toContain('Alpha Open'); expect(own.text).not.toContain('Beta Closed');
    const forged = await csv(a.t.admin, `type=events_table&${MAR}&collegeId=${b.college.id}`);
    expect(forged.status).toBe(404);
    expect((await csv(a.t.admin, `type=events_table&${MAR}&eventId=${evB.id}`)).status).toBe(404);
    const sa = await makeSuperAdmin();
    const narrowed = await csv(sa.token, `type=events_table&${MAR}&collegeId=${b.college.id}`);
    expect(narrowed.text).toContain('Beta Closed'); expect(narrowed.text).not.toContain('Alpha Open');
    const att = await csv(a.t.admin, `type=attendance_by_event&${MAR}`);
    expect(lines(att.text)[1]).toContain('Alpha Open'); expect(lines(att.text)[1]).toContain(',1,1,'); // registered 1, checked in 1
    const filtered = await csv(a.t.admin, `type=events_table&${MAR}&category=hackathon`);
    expect(lines(filtered.text)).toHaveLength(1);                    // header only: the filter is honoured
  });

  it('neutralises spreadsheet formulas in every text cell', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    const evil = ['=HYPERLINK("http://evil.example","x")', '+SUM(1,1)', '-2+3', '@cmd'];
    for (const [i, title] of evil.entries()) await pastEvent(t, at(`2026-03-1${i}T09:00:00Z`), { title: `${title}` });
    const events = await csv(t.t.admin, `type=events_table&${MAR}`);
    const body = events.text;
    for (const title of evil.slice(0, 4)) expect(body).toContain(`'${title.replace(/"/g, '""')}`);
    expect(body).not.toMatch(/(^|\r\n|,)"?=HYPERLINK/);
    const c = await College.create({ name: '=cmd|\' /C calc\'!A0 College', code: 'EVIL1', status: 'active' });
    const dir = await csv(sa.token, `type=tenant_directory&search=cmd`);
    expect(dir.text).toContain("'=cmd|"); expect(dir.text).not.toMatch(/(\r\n|,)=cmd/);
    void c;
  });

  it('caps the rows, says so in a header, and records the export in the audit log', async () => {
    const t = await makeTenant();
    for (let i = 1; i <= 5; i++) await pastEvent(t, at(`2026-03-0${i}T09:00:00Z`));
    (env as any).EXPORT_MAX_ROWS = 3;
    const res = await csv(t.t.admin, `type=events_table&${MAR}`);
    expect(lines(res.text)).toHaveLength(4); expect(res.headers['x-export-rows']).toBe('3'); expect(res.headers['x-export-truncated']).toBe('true');
    const log = (await AuditLog.findOne({ action: 'report.export', actorId: t.admin._id, entityId: 'events_table' }).sort({ createdAt: -1 }))!;
    expect(log.metadata).toMatchObject({ type: 'events_table', rows: 3, truncated: true, filters: { from: '2026-03-01', to: '2026-03-31' } });
    expect(String(log.collegeId)).toBe(t.college.id);
  });

  it('validates its inputs and never exports for people without permission', async () => {
    const t = await makeTenant();
    for (const qs of ['type=nope', '', `type=events_trend&from=bad`, `type=events_trend&from=2026-03-31&to=2026-03-01`, 'type=events_trend&granularity=hour']) expect((await csv(t.t.admin, qs)).status, qs).toBe(400);
    for (const tok of [t.t.student, t.t.organizer]) expect((await csv(tok, `type=events_trend&${MAR}`)).status).toBe(403);
    expect((await csv(t.t.admin, 'type=tenant_directory')).status).toBe(403);                    // platform-only report
    expect(await AuditLog.countDocuments({ action: 'report.export', outcome: 'denied', actorId: t.admin._id })).toBe(1);
    expect((await request(app).get(`${API}/reports/export?type=events_trend`)).status).toBe(401);
    const ai = await csv(t.t.admin, `type=ai_trend&${MAR}&departmentId=${t.dept.id}`);
    expect(ai.status).toBe(400);                                                                   // unavailable combination is refused, not faked
  });

  it('exports tenant usage: a college sees only itself, the platform sees all, and the audit log export omits metadata', async () => {
    const a = await makeTenant(), b = await makeTenant(); const sa = await makeSuperAdmin();
    await send('patch', sa.token, `/platform/tenants/${a.college.id}/config`, { limits: { maxEvents: 7 } });
    const own = await csv(a.t.admin, 'type=tenant_usage');
    expect(own.text).toContain(a.college.name.replace(/,/g, '')); expect(own.text).not.toContain(b.college.name);
    expect(own.text).toContain('Events'); expect(own.text).toContain('informational');
    const all = await csv(sa.token, 'type=tenant_usage');
    expect(all.text).toContain(a.college.name); expect(all.text).toContain(b.college.name);
    const one = await csv(sa.token, `type=tenant_usage&collegeId=${b.college.id}`);
    expect(one.text).not.toContain(a.college.name);
    const audit = await csv(a.t.admin, 'type=audit_log');
    expect(audit.status).toBe(200); expect(audit.text).toContain('tenant.config.update');
    expect(audit.text).not.toContain(b.college.id); expect(audit.text).not.toMatch(/maxEvents/);   // other tenant's entries and all metadata are absent
    const user = await makeUser({ role: 'student', collegeId: a.college._id }); void user;
  });
});

describe('CSV writer', () => {
  it('prefixes every dangerous leading character and quotes cells that need it', async () => {
    const { toCsv } = await import('../src/utils/csv');
    const out = toCsv(['h'], [['=1+1'], ['+1'], ['-1+2'], ['@SUM(A1)'], ['\t=1'], ['\r=1'], ['a,"b"'], ['plain'], [5], [-5], [null]]);
    const cells = out.replace(/^\uFEFF/, '').split('\r\n');
    expect(cells.slice(1, 5)).toEqual(["'=1+1", "'+1", "'-1+2", "'@SUM(A1)"]);
    expect(out).toContain("'\t=1"); expect(out).toContain("\"'\r=1\"");
    expect(out).toContain('"a,""b"""'); expect(cells).toContain('-5'); // real numbers are not text and stay numeric
  });
});
