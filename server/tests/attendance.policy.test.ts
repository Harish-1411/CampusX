import { describe, expect, it } from 'vitest';
import { DEFAULT_ATTENDANCE_SETTINGS as CFG, computeWindows, csvSafe, lateByMinutes, percent, sessionEnded, stateOfRecord } from '@campusx/shared';
import { toCsv } from '../src/utils/csv';
import { deriveToken, formatPassCode, newPassCode, normalisePassCode, TOKEN_RE } from '../src/modules/attendance/qr.service';

const T0 = new Date('2026-03-10T09:00:00Z');
const session = { startAt: T0, endAt: new Date(+T0 + 2 * 3_600_000) };

describe('attendance policy (pure)', () => {
  it('derives windows from event defaults and lets a session override them', () => {
    const w = computeWindows(session, CFG);
    expect(+w.checkInOpensAt).toBe(+T0 - 30 * 60_000);
    expect(+w.lateAfter).toBe(+T0 + 15 * 60_000);
    expect(+w.checkInClosesAt).toBe(+session.endAt);
    expect(+w.checkOutClosesAt).toBe(+session.endAt + 30 * 60_000);
    const o = computeWindows({ ...session, lateThresholdMinutes: 5, checkInOpensAt: new Date(+T0 - 5 * 60_000) }, CFG);
    expect(+o.lateAfter).toBe(+T0 + 5 * 60_000);
    expect(+o.checkInOpensAt).toBe(+T0 - 5 * 60_000);
  });

  it('calculates lateness at the boundary', () => {
    const w = computeWindows(session, CFG);
    expect(lateByMinutes(w, new Date(+T0 + 15 * 60_000))).toBe(0); // exactly on the threshold is on time
    expect(lateByMinutes(w, new Date(+T0 + 15 * 60_000 + 1))).toBe(1);
    expect(lateByMinutes(w, new Date(+T0 + 45 * 60_000))).toBe(30);
    expect(lateByMinutes(w, new Date(+T0 - 60_000))).toBe(0);
  });

  it('derives display states', () => {
    expect(stateOfRecord(null)).toBe('pending');
    expect(stateOfRecord({ status: 'present', checkedInAt: T0 })).toBe('checked_in');
    expect(stateOfRecord({ status: 'late', checkedInAt: T0 })).toBe('checked_in');
    expect(stateOfRecord({ status: 'present', checkedInAt: T0, checkedOutAt: T0 })).toBe('checked_out');
    expect(stateOfRecord({ status: 'absent' })).toBe('absent');
    expect(stateOfRecord({ status: 'excused' })).toBe('excused');
  });

  it('knows when a session has ended and rounds percentages', () => {
    expect(sessionEnded(session, new Date(+session.endAt + 1))).toBe(true);
    expect(sessionEnded(session, new Date(+T0 + 1))).toBe(false);
    expect(sessionEnded({ ...session, status: 'closed' }, T0)).toBe(true);
    expect(percent(2, 3)).toBe(66.7);
    expect(percent(0, 0)).toBe(0);
  });

  it('neutralises spreadsheet formulas', () => {
    for (const v of ['=1+1', '+cmd', '-2+3', '@SUM(A1)', '\tx']) expect(csvSafe(v).startsWith("'")).toBe(true);
    expect(csvSafe('Alice')).toBe('Alice');
    expect(toCsv(['a'], [['x,y'], ['say "hi"']])).toBe('\uFEFFa\r\n"x,y"\r\n"say ""hi"""\r\n');
  });
});

describe('QR token primitives', () => {
  it('derives a deterministic, opaque, well-formed token that changes with version and credential', () => {
    const a = deriveToken('64b000000000000000000001', 1);
    expect(a).toMatch(TOKEN_RE);
    expect(deriveToken('64b000000000000000000001', 1)).toBe(a);
    expect(deriveToken('64b000000000000000000001', 2)).not.toBe(a);
    expect(deriveToken('64b000000000000000000002', 1)).not.toBe(a);
    expect(a).not.toContain('64b000000000000000000001');
  });

  it('generates unbiased, unambiguous pass codes that round-trip through normalisation', () => {
    const codes = new Set(Array.from({ length: 2000 }, newPassCode));
    expect(codes.size).toBeGreaterThan(1990);
    for (const c of codes) expect(c).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    const c = [...codes][0]!;
    expect(normalisePassCode(formatPassCode(c).toLowerCase())).toBe(c);
  });
});
