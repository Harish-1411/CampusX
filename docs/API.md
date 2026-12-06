# API reference (Slices 1–2) — base path `/api/v1`

> Slice 4 (attendance, QR passes, notifications, Socket.IO) is documented in [ATTENDANCE.md](ATTENDANCE.md).
> **Slice 5** (chat: conversations, messages, reactions, receipts, attachments, moderation, directory, presence; notification categories & preferences; all Socket.IO events) is documented in [CHAT.md](CHAT.md).

Success: `{ "success": true, "data": …, "meta"?: { page, limit, total, totalPages } }`
Error: `{ "success": false, "error": { "code", "message", "details"? }, "requestId" }`
Authenticated routes need `Authorization: Bearer <accessToken>`. Cookie routes (`/auth/refresh`, `/auth/logout`) need the header `X-CampusX-Client: web`.
Unknown body fields are rejected with `400 VALIDATION_ERROR`. List endpoints accept `page` (default 1) and `limit` (default 20, max 100).

## Auth
| Method & path | Access | Notes |
|---|---|---|
| POST `/auth/register` | public (rate-limited) | Student only. Body: `name, email, password, collegeId?, departmentId?`. Sets refresh cookie. |
| POST `/auth/login` | public (rate-limited) | `email, password`. 423 when locked, 403 `ACCOUNT_PENDING/SUSPENDED/COLLEGE_INACTIVE`. |
| POST `/auth/refresh` | cookie | Rotates the refresh token, returns a new access token. |
| POST `/auth/logout` | cookie | Revokes the current refresh token. |
| POST `/auth/logout-all` | any | Revokes all sessions. |
| GET `/auth/me` | any | `{ user, college }`. |
| POST `/auth/change-password` | any | `currentPassword, newPassword`; revokes other sessions. |
| POST `/auth/forgot-password` | public | Always `202`. |
| POST `/auth/reset-password` | public | `token, newPassword`. |
| POST `/auth/bootstrap` | `X-Bootstrap-Token` | One-time first Super Admin. |

## Colleges
| Method & path | Access |
|---|---|
| POST `/colleges/apply` | public — `{ college:{name,code,…}, admin:{name,email,password} }` creates a *pending* college |
| GET `/colleges/public` | public — approved colleges only, `search` |
| GET `/colleges` | super admin — `status`, `search` |
| GET `/colleges/:id` | super admin, or a member of that college |
| PATCH `/colleges/:id` | super admin, or that college's admin (name/code: super admin only) |
| POST `/colleges/:id/approve · reject · suspend · reactivate` | super admin — `reason` required for reject/suspend; invalid transitions → 409 |

## Departments (tenant-scoped)
GET `/departments` (all roles; `search`, `isActive`; super admin may add `collegeId`) · GET `/departments/:id` · POST `/departments` · PATCH `/departments/:id` · DELETE `/departments/:id` (archives) — writes: college admin only.

## Users
| Method & path | Access |
|---|---|
| GET `/users` | super admin (all) / college admin (own college) — `role, status, departmentId, search` |
| POST `/users` | super admin / college admin — omit `password` to send an invitation e-mail |
| GET · PATCH `/users/:id` | same scope |
| PATCH `/users/:id/role` | same scope, within `ASSIGNABLE_ROLES` |
| POST `/users/:id/suspend` · `/reactivate` | same scope |
| PATCH `/users/me` | any — profile fields only |

## Other
GET `/audit-logs` (super admin all / college admin own college; `action, actorId, entityType, outcome, from, to`) · GET `/stats/overview` (role-aware counts) · GET `/health`.


---

# Slice 2 — Events, registrations and teams

## Public catalogue (optional authentication)
A valid bearer token personalises the result (private events of your own college, your registration state); an absent or invalid token is treated as anonymous.

| Method & path | Notes |
|---|---|
| GET `/catalog/events` | Public events in status published / registration_open / ongoing / completed… Query: `q` (title, tag, description), `category` (single or comma list), `mode`, `participation` (`individual`\|`team`), `collegeId`, `when` (`current` default, `upcoming`, `ongoing`, `past`, `all`), `registrationOpen=true`, `from`, `to`, `sort` (`soonest` default, `latest`, `closing`, `newest`), `page`, `limit` (≤100). Unknown values → 400. |
| GET `/catalog/events/:slugOrId` | Details plus a `viewer` block: `{ canManage, eligibility:{ok,code,message}, registration, team }`. `meetingUrl` is only returned to confirmed registrants and managers. 404 for drafts, cancelled events and private events of other colleges. |

Catalogue payloads never contain organizers, creators, approval data or status history.

## Event management — organizer (own / assigned events) and college admin (whole college)
| Method & path | Notes |
|---|---|
| GET `/events` | `status`, `category`, `search`, pagination. Organizers see only events they created or are assigned to. |
| POST `/events` | Creates a **draft**. Strict body; `collegeId`, `status`, counters, `createdBy`, `slug`… are rejected with 400. `organizerIds` is college-admin only. |
| GET `/events/:id` | Full detail with organizers, eligible colleges and status history. |
| PATCH `/events/:id` | Draft/rejected: every field. Approved/published/registration open: only `description, tags, bannerUrl, venue, meetingUrl, capacity, registrationClosesAt` (others → 409 `FIELD_LOCKED`). Pending/ongoing/completed → 409 `EVENT_LOCKED`. Capacity below the confirmed count → 409 `CAPACITY_BELOW_CONFIRMED`; raising/removing it promotes the waitlist. |
| DELETE `/events/:id` | Draft or rejected only (else 409). |
| POST `/events/:id/transition` | Body `{ action, note? }`, see the lifecycle below. |
| GET `/events/:id/registrations` | `status`, `search`, pagination; response includes `summary` counts and waitlist positions. |
| POST `/events/:id/registrations/:regId/remove` | `{ reason? }`: status becomes `rejected`, waitlist is promoted, the person cannot re-register. |
| GET `/events/:id/teams` | Teams of the event (never includes join codes). |

### Lifecycle (enforced on the server, atomically)
| Action | From → To | Who |
|---|---|---|
| `submit` | draft, rejected → pending_approval | manager (needs a complete event) |
| `withdraw` | pending_approval → draft | manager |
| `approve` | pending_approval → approved | **college admin** |
| `reject` | pending_approval → rejected | **college admin**, `note` required |
| `publish` | approved → published | manager |
| `open_registration` | published → registration_open | manager |
| `start` | published / registration_open → ongoing | manager |
| `complete` | ongoing → completed | manager |
| `cancel` | any non-final status → cancelled | manager; cancels registrations, disbands teams, notifies |

Anything else → `409 INVALID_TRANSITION`. Concurrent transitions: exactly one wins.

## Registrations (students)
| Method & path | Notes |
|---|---|
| POST `/registrations` | `{ eventId }` for **individual** events. Returns `{ registration, outcome:'confirmed'\|'waitlisted', waitlistPosition, conflicts[] }`. `conflicts` lists overlapping events (a warning, not an error). |
| GET `/registrations/mine` | Own registrations with event info and waitlist position. |
| POST `/registrations/:id/cancel` | Own registration only (others → 404). Promotes the next waitlisted person. Team registrations must be changed through the team. |

Errors: `ALREADY_REGISTERED`, `REGISTRATION_NOT_OPEN`, `REGISTRATION_NOT_STARTED`, `REGISTRATION_CLOSED` (409); `NOT_ELIGIBLE` (403); `REGISTRATION_REJECTED` (409, organizer removed you); `EVENT_STARTED` (409).

**Eligibility:** the organising college's students are always eligible. Others are eligible if the event lists their college, or (when it lists none) allows external colleges (including students without a college). Private events are restricted to the organising college.

## Teams (students; organizers may read)
| Method & path | Notes |
|---|---|
| POST `/teams` | `{ eventId, name }`: creates the team, registers the leader, returns the **join code** (leader only). Names are unique per event (case-insensitive). |
| GET `/teams` | Teams I belong to or am invited to (`myStatus`). |
| GET `/teams/:id` | Members, or organizers of the event. Others → 404. `joinCode` only for the leader. |
| POST `/teams/join` | `{ code }`: join and register atomically (rate-limited). |
| POST `/teams/:id/invite` | Leader: `{ email }`. Pending invitations count toward the team maximum. |
| POST `/teams/:id/respond` | Invitee: `{ accept }`. |
| POST `/teams/:id/leave` | Members (not the leader) while the event has not started. |
| DELETE `/teams/:id/members/:userId` | Leader removes a member (cannot rejoin by code). |
| POST `/teams/:id/disband` | Leader: cancels every member's registration. |
| POST `/teams/:id/regenerate-code` | Leader. |

## Stats
`GET /stats/overview` now also returns `scope: "organizer"` (own events by status, registration totals, upcoming events) for organizers and an `events` block (counts by status, including pending approvals) for college admins.

## AI career platform (Slice 6)
All endpoints live under `/api/v1/ai` and are documented in **[AI.md §5](AI.md#5-api-reference)** (status, dashboard, assistant + SSE streaming, resumes and analysis, job matching, skills, roadmap, interviews, usage). New error codes: `AI_NOT_CONFIGURED` (503), `AI_LIMIT_REACHED` (429), `AI_TIMEOUT` (504), `AI_PROVIDER_RATE_LIMITED` (429), `AI_PROVIDER_AUTH` / `AI_PROVIDER_REJECTED` / `AI_PROVIDER_UNAVAILABLE` / `AI_BAD_RESPONSE` (502), `ANALYSIS_IN_PROGRESS`, `MATCH_IN_PROGRESS`, `ANALYSIS_NOT_READY`, `ALREADY_ANSWERED`, `RESUME_LIMIT_REACHED` (409).


# Certificates & gamification (Slice 7)
All authenticated routes need `Authorization: Bearer <access token>`. Errors use the standard envelope. IDs are validated; other colleges' records return **404**. Rate limits: `certificates` 120/min and `gamification` 240/min per user; `verify` 30/min per IP.

## Public verification (no authentication)
| Method & path | Notes |
|---|---|
| `GET /public/certificates/verify/:code` | `200 {status:'valid', certificateNumber, type, typeLabel, title, recipientName, eventName, collegeName, issuedAt}` · `200 {status:'revoked', certificateNumber, collegeName, revokedAt, message}` · `404 CERTIFICATE_NOT_FOUND` (unknown *and* malformed codes). `Cache-Control: no-store`. |

## Certificates — student
| Method & path | Notes |
|---|---|
| `GET /certificates/mine?status=&page=&limit=` | own certificates (no verification code in lists) |
| `GET /certificates/:id` | own certificate detail incl. `verificationCode`, `verifyUrl`, snapshot text |
| `GET /certificates/:id/download` | PDF; `409 CERTIFICATE_REVOKED` for revoked, `409 GENERATION_FAILED` if rendering fails |

## Certificates — staff (`certificate:manage`; super admin read-only via `certificate:read_all`)
| Method & path | Notes |
|---|---|
| `GET /certificates?q=&status=&type=&eventId=&from=&to=&collegeId=&page=&limit=` | search (number prefix, holder, event). Organizers: own events only. `collegeId` only narrows for super admin |
| `GET /certificates/reports/summary` | totals, by type, top events, last-30-days |
| `GET /certificates/events/:eventId/template/:type` | effective template (`isDefault` when unsaved) + college signatory defaults |
| `PUT /certificates/events/:eventId/template/:type` | upsert (`title, bodyText, footerText?, signatoryName?, signatoryTitle?, accentColor?, eligibility{requireAttendance, minAttendancePercent, minSessionsAttended, includeLate}, autoIssue?, active?`); unknown fields and `{{placeholders}}` → 400 |
| `GET /certificates/events/:eventId/template/:type/preview.pdf` | watermarked sample PDF |
| `GET /certificates/events/:eventId/eligibility?type=&filter=all\|eligible\|pending\|issued\|ineligible&q=&page=&limit=` | roster with attendance, verdict, reasons, existing certificate; top-level `summary`, `template` |
| `POST /certificates/events/:eventId/issue` | body `{type, userIds:[…≤500]}` **or** `{type, all:true}` → `201 {total, issued, alreadyIssued, ineligible, failed, results[]}`; a single ineligible student → `409 NOT_ELIGIBLE` |
| `POST /certificates/:id/revoke` | `{reason ≥5}` → `409 ALREADY_REVOKED` if repeated |
| `POST /certificates/:id/reissue` | college admin only; `{reason ≥5}` → `201` new certificate; `409 CERTIFICATE_EXISTS` on a race |

## Gamification
| Method & path | Role | Notes |
|---|---|---|
| `GET /gamification/me/profile` | student | totals, month, rank, earned badges, progress, active rules, privacy |
| `GET /gamification/me/history?kind=points\|badge&page=&limit=` | student | own ledger, newest first |
| `POST /gamification/me/refresh` | student | idempotent: awards verified-but-unpaid attendance/certificate/career points → `{checked, awarded, byRule, points, newBadges}` |
| `PATCH /gamification/me/settings` | student | `{leaderboardVisibility:'visible'\|'anonymous'}` |
| `GET /gamification/rules` | any member | effective rules for the caller's college |
| `PATCH /gamification/rules/:key` | college admin | `{points?, active?, maxPerUser?}`; unknown keys → 400 |
| `GET /gamification/badges?all=true` | student / admin | admins also see inactive + `awardedCount` |
| `POST /gamification/badges`, `PATCH /gamification/badges/:id` | college admin | validated criteria; ≤50 per college; duplicate name 409 |
| `GET /gamification/awards?q=&kind=&ruleKey=&eventId=&userId=&from=&to=` | college admin | award history with student names |
| `GET /gamification/reports/summary` | college admin | totals, by rule, badges, last 30 days |
| `POST /gamification/events/:eventId/sync` | organizer of the event / college admin | backfill points for the event's attendees |
| `GET /gamification/leaderboard?period=all_time\|monthly\|event&month=YYYY-MM&eventId=&collegeId=&page=&limit≤100` | student, organizer, college admin, super admin | `data[]`, `meta`, `me`, `label`, `privacyNote` |

There is deliberately **no endpoint to award or adjust points**.

## Audit log filter (extended in Slice 8)
`GET /audit-logs?actionPrefix=certificate.` (or `gamification.`) lists only actions starting with that prefix (`[a-z][a-z0-9_.]{0,39}`).

`GET /audit-logs` also accepts `q` (free text over action, entity type, actor e-mail; a 24-hex value matches an entity id), `actor` (e-mail contains), `from`/`to` (ISO date-times; `from` must not be after `to`), `outcome`, `entityType`, `actorId`, `page`, `limit≤100`. **Super admins only:** `collegeId` (one tenant) and `platformOnly=true` (entries that belong to no college); for other roles both are ignored — a college administrator can only ever see their own college. For super admins each item carries `tenant: { id, name, code } | null` next to the unchanged `collegeId`. There are no write endpoints for audit entries (`PUT/PATCH/DELETE /audit-logs/…` → 404), and the model refuses updates, deletes and bulk writes.

# Analytics, tenants and operations (Slice 8)

All responses use the standard envelope. **Filters** (query string, validated server-side): `from`, `to` (`YYYY-MM-DD`, both inclusive, UTC; default last 30 days; max 366 days), `compare=true` (previous equal-length period), `granularity=day|week|month` (default by range length), `collegeId` (super admin only; any other value for a college admin → 404), `departmentId`, `eventId`, `category`. A foreign id (another college's event/department/college) is always **404**, never an empty result.

## Analytics (`analytics:college` college admin, `analytics:platform` super admin)
| Endpoint | Notes |
|---|---|
| `GET /analytics/summary` | `cards[]`: key, label, section, kind (`count`/`percent`/`decimal`), `value`, `previous`, `change`, `changePercent`, `available`. Undefined rates are `null`, never 0. |
| `GET /analytics/sections/:section` | section ∈ events, attendance, students, certificates, gamification, ai, communications → `totals`, `previousTotals`, `trend[]` (zero-filled buckets), `extra`, or `available:false` + `reason` when a filter cannot be honoured |
| `GET /analytics/events?page&limit≤100` | events held in the period with seats, utilisation, attendance rate, certificates (drill-down table) |
| `GET /analytics/events/:id` | one event's registrations, capacity, per-session attendance, certificates, points, daily trends — counts only |
| `GET /analytics/colleges?search&page&limit` | super admin: per-college counts for the period |
| `GET /analytics/me` | student (`analytics:own`): own data only; 403 `FEATURE_DISABLED` when the college switched it off |

## Reports (CSV)
`GET /reports/export?type=…` + the same filters (`status`, `search` for the directory). Types: `events_trend, events_table, attendance_trend, attendance_by_event, students_trend, certificates_trend, gamification_trend, ai_trend, communications_trend` (analytics permission), `tenant_usage` (college admin: own; super admin: all or `collegeId`), `tenant_directory` (super admin), `audit_log` (audit permission; no metadata column). Response: `text/csv` (UTF-8 BOM, attachment), headers `X-Export-Rows`, `X-Export-Truncated`. Rows are capped at `EXPORT_MAX_ROWS`. Text cells starting with `= + - @ TAB CR` are prefixed with `'`. Every export (and every refused export) writes a `report.export` audit entry with the type, row count and filters.

## Tenant usage and configuration
| Endpoint | Who | Notes |
|---|---|---|
| `GET /tenant/usage` | college admin (`tenant:usage_view`) | own college: `limits[]` (used, limit, percent, state, enforcedBy), `info[]` (informational, unlimited), `features`, `warnings[]` |
| `GET /platform/overview` | super admin (`tenant:manage`) | tenants by status, people by role, events by status, 24 h / 7 d activity, audit outcomes, tenants near/at limit |
| `GET /platform/tenants?status&search&sort&page&limit≤100` | super admin | directory with usage and limits per tenant |
| `GET /platform/tenants/:id` | super admin | profile, config, usage, people by role/status (counts), 30-day activity |
| `PATCH /platform/tenants/:id/config` | super admin | `{limits:{maxUsers,maxEvents,maxCertificates,maxAiRequestsPerMonth}: int≥0\|null, features:{ai,certificates,studentAnalytics}, notes}`; strict validation; audited with before/after (`tenant.config.update`) |
| `POST /platform/tenants` | super admin | onboards `{college, admin{name,email,password?}, activate?, config?}` through the existing apply + approve workflow; without a password the admin gets the invite e-mail; audited (`tenant.onboard`) |
| `POST /colleges/:id/{approve,reject,suspend,reactivate}` | super admin | unchanged Slice 1 status workflow, used by the tenants page |
| `GET /ops/status` | super admin (`ops:view`) | real checks: database ping/read/transactions, process, memory, sockets, AI/SMTP configured (booleans), maintenance flag. Always 200; `status` is `ok/degraded/down`. Public `GET /health` is unchanged. |

Limit errors: **403** `TENANT_LIMIT_REACHED` (details `{resource, limit, used}`) on creating a user (admin create or student self-registration into the college), an event, a certificate, or an AI request; **403** `FEATURE_DISABLED` for a switched-off feature.
