# Slice 4 — Smart QR attendance & check-in

Everything lives under `/api/v1/attendance` (plus `/api/v1/notifications` and a Socket.IO channel on the same port).
All routes require sign-in. **Authorization is always decided on the server**: the UI only hides buttons.

## 1. How it works

1. A **confirmed** student opens *My registrations → QR pass*. The server creates **one pass per registration** (idempotent) and returns an opaque token. The browser draws the QR locally.
2. At the gate an organizer opens **Attendance → Scanner**, picks *Check in* or *Check out* (and a session, or leaves it on *Automatic*), and scans. The server validates everything and records the result atomically.
3. Every scan is pushed over Socket.IO to the event's dashboard and the student's notifications.

### Lifecycle rules
| Rule | Behaviour |
|---|---|
| Check-in/out only while the event is **ongoing** | The scanner offers *Mark event as ongoing* for published / registration-open events. |
| Manual check-in/out | Event `ongoing` or `completed`. Reason (≥ 5 chars) is mandatory. |
| Corrections | Event `ongoing` or `completed`; **locked** after results are published or the event is cancelled (`EVENT_LOCKED`). |
| Eligibility | Confirmed registration (always) + optional "team must be ready" rule. Waitlisted/cancelled/removed people can never check in. |
| Absent | **Derived**, not stored: a confirmed person with no check-in becomes *Absent* once the session ends or is closed (no scheduler needed). Before that they are *Not checked in*. An organizer can also mark someone absent/excused explicitly. |
| Late | Checked in after `session start + late threshold`. A late person is also checked in (`status: 'late'`). |
| Sessions | Every event has ≥ 1 session. Events without any get one automatic session spanning the event. Multi-day = several sessions. One record per (session, person). |

### States (as required) and how they are stored
| Spec state | Representation |
|---|---|
| Not Checked In | no record for a confirmed registration |
| Checked In | record, `checkedOutAt` empty |
| Checked Out | `checkedOutAt` set |
| Late | `status: 'late'` / `isLate: true` |
| Absent | derived after the session ends, or `status: 'absent'` |
| Manually Updated | `manuallyUpdated: true` + `corrections[]` history |

### Percentages
* **Event attendance %** = people with ≥ 1 attended session ÷ confirmed registrants.
* **Session participation %** = attended session slots ÷ (registrants × sessions).
* **A student's %** = sessions attended ÷ sessions that have started (or been closed).

## 2. Security model

| Requirement | Implementation |
|---|---|
| Opaque, secure token | `cx1.` + base64url(HMAC-SHA256(`QR_SECRET`, `credentialId:version`)) = 256 bits, no personal data. |
| Only hashes stored | The DB holds `SHA-256(token)` (unique index, `select:false`, never serialized). The owner can still re-open the pass because the token is **re-derivable**, so no secret is stored. |
| Event/registration binding | A credential row is bound to one `(event, registration, user)`. The scan route carries the event id; a genuine token from another event answers `WRONG_EVENT` and reveals nothing about its owner. |
| Expiry & validity window | `validFrom`/`expiresAt` computed from the sessions (+ `QR_GRACE_MINUTES`) and re-synced whenever sessions/settings change. |
| Revocation / regeneration | Organizer revoke, organizer regenerate (version++ kills the old QR; scanning it says `PASS_REPLACED`), automatic revoke when a registration is cancelled/removed or the event is cancelled. A revoked pass cannot be re-displayed, and a student cannot undo an organizer revocation. |
| Replay / duplicates | Unique `(sessionId, userId)` + atomic upsert (`$setOnInsert`); check-out is a conditional `findOneAndUpdate` requiring "checked in and not checked out". `clientScanId` makes network retries idempotent. |
| Concurrency | 20 simultaneous scans of one pass → exactly 1 record, 1 audit entry, 1 notification (tested). Corrections use an optimistic `rev` counter, so a scan and a correction never overwrite each other. |
| Tenant isolation | Every organizer endpoint goes through `loadManaged` (tenant **and** event ownership): other colleges and unassigned organizers get **404**. Sockets use the same rule. |
| Roles | Students: own data only. Judges: nothing. Organizers (assigned to the event) and college admins: scan, manage, export. Super admin has no tenant and (as in Slice 2) manages no events. |
| Rate limiting | New **per-user** limiters (`scan`: 120/min, `attendance`: 300/min). The per-IP global limiter now skips `/attendance` and `/notifications` — a whole gate shares one NAT address and would otherwise be throttled at ~40 scans/min. |
| Audit | `attendance.qr.issue/regenerate/revoke/reactivate/bulk_issue`, `check_in`, `check_out`, `manual_check_in/out`, `correction`, `session.*`, `settings.update`, `export`, `export_own`, and `scan.rejected` (failures, **never the token**). |
| Exports | CSV formula-injection guard, UTF-8 BOM for Excel, no email unless a **college admin** asks, 50 000-row cap, same tenant/ownership check as the screens. |
| Privacy | The QR contains no name, id or email. Roster/summary/history responses never contain tokens or hashes (tested). Students can only read their own attendance. Socket payloads contain a name and state, nothing else. |
| Sockets | Handshake runs the same DB-backed identity check as REST; connections are closed when the access token expires; rooms are per event and join-checked. |

**Known property of static passes:** a QR is a bearer credential. If a student sends a screenshot to a friend who is scanned first, the friend is checked in as that student. Mitigations: the scanner shows name, roll number and college for visual verification; duplicates are blocked; organizers can regenerate a pass instantly. Rotating tokens remain a possible future enhancement.

## 3. Database changes
No data migration is needed (the attendance collections were never written to before).

| Collection | Change |
|---|---|
| **`qrcredentials`** (new) | `collegeId, eventId, registrationId, userId, participantCollegeId, passCode, tokenHash, retiredHashes[], version, status, validFrom, expiresAt, issuedBy, regeneratedAt, revokedAt, revokedBy, revokeReason, lastScannedAt`. Unique: `tokenHash`; `(eventId, registrationId)`; `(eventId, passCode)`. |
| `attendancerecords` | + `credentialId, checkedOutAt, checkOutMethod, checkedOutBy, isLate, lateByMinutes, scannedBy, participantCollegeId, departmentId, checkInScanId, checkOutScanId, manuallyUpdated, corrections[], rev`. `checkedInAt` no longer defaults to "now" (absent records have none). Unique `(sessionId, userId)` unchanged. |
| `sessions` | + `checkInOpensAt, checkInClosesAt, lateThresholdMinutes, checkOutOpensAt, checkOutClosesAt, dayNumber, isDefault` and a partial unique index on `(eventId, isDefault)`. The Slice 1 token fields are left in place, **reserved** for a future kiosk QR. |
| `events` | + `attendance { enabled, checkInOpensMinutesBefore, lateThresholdMinutes, checkOutGraceMinutes, requireTeamReady }` (edited only through `PATCH …/settings`). |
| `notifications` | + types `attendance_checkin`, `attendance_checkout`, `attendance_update`. |

## 4. API reference
Errors use the standard envelope. Scan/state refusals carry a machine-readable `error.code` and, where safe, `error.details` (`attendee`, `record`, `sessions`, …). Refusals of a pass are `422`; state conflicts are `409`.

### QR passes
| Method & path | Who | Notes |
|---|---|---|
| POST `/events/:eventId/qr` | student (own) · organizer/admin | Student: body `{}` → own pass (idempotent). Organizer: `{registrationId, reason?}` regenerates/issues, or `{all:true}` bulk-issues missing passes. |
| GET `/events/:eventId/my-pass` | student | Own pass + student/college/event/registration data. `token` is `null` when revoked. `Cache-Control: no-store`. |
| POST `/qr/:id/revoke` | organizer/admin | `{reason}` (≥ 5 chars). |

### Scanning
| Method & path | Who | Notes |
|---|---|---|
| POST `/events/:eventId/scan` | organizer/admin | `{token, mode: check_in\|check_out, sessionId?, clientScanId?}`. Codes: `INVALID_PASS WRONG_EVENT PASS_REVOKED PASS_REPLACED PASS_EXPIRED PASS_NOT_YET_VALID REGISTRATION_INACTIVE TEAM_NOT_READY EVENT_NOT_ONGOING ATTENDANCE_DISABLED NO_ACTIVE_SESSION SESSION_REQUIRED SESSION_CLOSED CHECKIN_NOT_OPEN CHECKIN_CLOSED CHECKOUT_NOT_OPEN CHECKOUT_CLOSED DUPLICATE_CHECK_IN NOT_CHECKED_IN ALREADY_CHECKED_OUT`. |
| POST `/events/:eventId/manual-check-in` · `manual-check-out` | organizer/admin | `{registrationId, sessionId?, reason}`. |
| GET `/events/:eventId/lookup?q=&sessionId=` | organizer/admin | Manual fallback: pass code, registration id, roll number, e-mail or name (max 10 results). |

### Attendance data
| Method & path | Notes |
|---|---|
| GET `/events/:eventId` | Roster. Query: `page, limit, sessionId, state (pending\|checked_in\|checked_out\|late\|absent\|excused\|manual), search, collegeId, departmentId`. |
| GET `/events/:eventId/summary?sessionId=&tz=` | Totals, per-session, college-wise, department-wise, timeline, recent activity. |
| GET `/events/:eventId/history?tz=&sessionId=` | Per-day buckets; with `&date=YYYY-MM-DD` the paginated records of that day. |
| GET `/events/:eventId/attendees/:registrationId` | Per-session detail with correction history. |
| PATCH `/:attendanceId/correction` | `{reason, status?, checkedInAt?, checkedOutAt?|null}`. 409 `RECORD_CHANGED` on a concurrent edit. |
| GET `/my-attendance` · `/my-attendance/export?format=csv\|pdf&tz=` | Student portal (own data only). |

### Sessions & settings
`GET/POST /events/:eventId/sessions` · `PATCH/DELETE /sessions/:sessionId` (delete only while it has no records) · `GET/PATCH /events/:eventId/settings`.

### Reports
`GET /events/:eventId/export?type=event|student|college|department|session|late|absentees|records&format=csv|pdf&sessionId=&registrationId=&tz=&includeEmail=true`

### Notifications
`GET /notifications?page&limit&unread=true` (`summary.unread` = unread count) · `POST /notifications/:id/read` · `POST /notifications/read-all`.

### Socket.IO (same origin, path `/socket.io`)
Connect with `auth: { token: <access token> }`. Client → server: `attendance:subscribe(eventId, ack)`, `attendance:unsubscribe(eventId)`. Server → client: `attendance:update {type, eventId, sessionId, at, attendee{registrationId,name,state,isLate,method}}` (event room) and `notification:new {id,type,title,message,link,createdAt}` (user room). The UI falls back to 15-second polling whenever the socket is down.

## 5. Dependencies
Server: `socket.io`, `pdfkit` (dev: `@types/pdfkit`, `socket.io-client` for tests).
Client: `socket.io-client`, `qrcode`, `@zxing/browser` + `@zxing/library` (QR decoding), `recharts` (charts). Dev: `vitest@2`, `jsdom@26`, `@testing-library/*`, `@vitejs/plugin-basic-ssl`.
`@zxing/browser` and `recharts` are **lazy-loaded** (scanner and chart chunks), so the main bundle did not grow.

## 6. Environment variables
| Variable | Default | Purpose |
|---|---|---|
| `QR_SECRET` | dev: derived from `JWT_ACCESS_SECRET` | ≥ 32 chars, **required in production**. Rotating it invalidates every issued pass. |
| `QR_GRACE_MINUTES` | 120 | How long a pass stays valid after the last session ends. |
| `VITE_SOCKET_URL` (client, optional) | page origin | Set when the API is on a different origin (e.g. Vercel + Render). |

For a Vercel + Render deployment, `CLIENT_ORIGINS` must list the Vercel origin (used for both CORS and Socket.IO CORS), and Render must allow WebSockets (it does by default).

## 7. Windows: running and testing the camera
```powershell
npm install
copy server\.env.example server\.env      # only if you do not have one yet
npm run dev                                # API on :5000, web app on :5173
```
* **On the same PC**: open **http://localhost:5173**. Browsers treat `localhost` as a secure context, so the camera works.
* **From a phone** (recommended way to test the scanner): browsers refuse the camera on plain `http://192.168.x.x`. Run the web app in HTTPS mode instead, in two terminals:
  ```powershell
  npm run dev:server
  npm run dev:https -w client
  ```
  Find your PC's address with `ipconfig` (IPv4), open **https://\<that-address\>:5173** on the phone (same Wi-Fi), and accept the self-signed certificate warning. API and WebSocket traffic go through the same origin, so nothing else changes. If it does not load, allow Node.js on **Private networks** in Windows Firewall.
* Give two devices different jobs: a laptop/phone showing the student's **QR pass** and a second device scanning it.
* The seed creates **"Vaigai Tech Day (live now)"**, already ongoing with two sessions and five registered students. Sign in as `organizer.vaigai@campusx.example` to scan, and as `student1.vaigai@campusx.example` (or any seeded student) to open a pass.

## 8. Manual testing checklist
Use the seeded accounts (password `CampusX@Demo2026`).

**QR pass (student)**
- [ ] Sign in as `student1.vaigai…` → *My registrations* → *QR pass* on "Vaigai Tech Day": QR, name, college, event, date, venue, registration ID, status are shown.
- [ ] *Download QR code* saves a PNG. The page text never shows the raw token.
- [ ] A student not registered for the event, or with a cancelled registration, gets no pass.

**Scanner (organizer)**
- [ ] *Attendance → Scanner*: *Start camera* asks permission; deny it → a clear message; allow it → live preview. *Stop camera* turns it off.
- [ ] With several cameras, the switch button / picker changes camera (rear is the default).
- [ ] Scan the student's QR (second device): green "Checked in", name/roll/college shown, live count increases.
- [ ] Scan it again: amber "Already checked in" with the first time. Still exactly one record.
- [ ] Switch to *Check out*, scan: "Checked out". Scan again: "Already checked out". Check out someone who never checked in: refused.
- [ ] Open a pass of another event / a revoked pass / a regenerated old screenshot: red error, nothing recorded.
- [ ] Type a pass code, roll number or name in *Manual lookup*, then check in manually (reason required).
- [ ] Open the page on http://\<LAN-IP\>:5173: the secure-connection message appears (expected); on https it works.

**Live dashboard**
- [ ] Dashboard open on one screen, scan on another: numbers, chart, recent activity update **without refresh**; badge says *Live*. Stop the API briefly → *Reconnecting…* and recovery.
- [ ] College-wise and department-wise bars, per-session table (multi-session), late and absent counts.

**Sessions & rules**
- [ ] *Sessions*: add Day 1 / Day 2 sessions; invalid times are refused; a session with records cannot be deleted, only closed.
- [ ] Change *late after* to 5 minutes → the next arrival is marked late. Close a session → no more check-ins; unattended people become *Absent*.

**Attendees & corrections**
- [ ] Filters (status, session, college, department), search, pagination.
- [ ] Open a person → per-session detail → *Correct attendance* (reason required) → history shows who/when/why; the student gets a notification.
- [ ] *Regenerate* a pass: the old QR is refused as "replaced". *Revoke*: the student's pass page shows "revoked".

**Reports**
- [ ] Download every report as CSV and PDF; open the CSV in Excel (names with accents look right). A student whose name starts with `=` appears as text.
- [ ] Only a college admin sees *Include email addresses*.

**Student portal**
- [ ] *My attendance*: overall %, per-event and per-session status, history tab, CSV/PDF report, bell shows the check-in notification (live).

**Isolation**
- [ ] Sign in as `organizer.kaveri…` and try to open the Vaigai event's attendance URL → not found.

## 9. Known limitations
* **Not verified on real hardware.** Camera decoding was tested with the QR library mocked (permission, start/stop, de-duplication, error states). I could not run a real camera, a real phone or a real browser (no Playwright/Cypress end-to-end tests) in the build environment. Please run the checklist above on a device.
* A static QR is a bearer credential (see §2).
* Check-in requires the event to be marked **ongoing** manually (there is no scheduler); forgetting yields `EVENT_NOT_ONGOING`, and the scanner offers the action.
* *Absent* is computed at read time; nothing is written for absentees.
* Real-time uses a single Socket.IO node (no Redis adapter), fine for one Render instance; horizontal scaling needs the adapter.
* Roster search matches at most 500 users; manual lookup returns at most 10 people. Exports are capped at 50 000 rows (large PDFs are slow).
* Timestamps in reports and day-buckets use the **browser's** time zone (sent as `tz`).
* Rotating `QR_SECRET` invalidates all passes; students re-open their pass and get a new one only if an organizer regenerates it (bulk regenerate is not built).
* The notification centre shows the latest 15 items (no history page).
* Only one eligibility rule exists beyond "confirmed registration": *team must be ready*.
* **Slice 3 is still unfinished** (submissions, judging, results, leaderboard, certificates have no API/UI). Slice 4 does not touch those modules; "Slice 3 regression" is limited to its existing 31 unit tests and model tests.
