# Slice 8 — Analytics, tenant administration, limits and reports

## 1. Principles
* **Read-only.** Analytics never write to a source collection (a test snapshots Events, Registrations and AttendanceRecords before and after).
* **Server-decided scope.** The tenant of every query comes from the authenticated session. A college administrator is pinned to their college; naming another college, event or department returns **404**. Platform administrators see aggregates across colleges and may narrow to one.
* **Aggregates, not people.** Platform views never list students. College views list no individuals except the opt-in-respecting top-10 points summary (students who chose *anonymous* stay anonymous). Chat is counted, its text is never read; AI prompts/responses are never shown.
* **Honest numbers.** A rate whose denominator is zero is `null` and shown as “—”, never 0 %. Sections that cannot honour a filter return `available:false` with the reason instead of ignoring the filter silently.

## 2. Time handling
Days are **UTC calendar days**; `from` and `to` are both inclusive (`to=2026-03-31` includes 23:59:59.999 on 31 March). Internally the window is half-open `[from 00:00, to+1 day 00:00)`. The comparison period is the equally long window immediately before. Trends are bucketed by day (≤62 days), ISO week starting Monday (≤200 days) or month, with empty buckets filled with zeros. Maximum range: 366 days.

## 3. Metric definitions
| Metric | Definition |
|---|---|
| Events created | Events whose record `createdAt` is in the period |
| Published / completed / cancelled | An event counts **once**, at the earliest status-history transition to that status inside the period |
| Registrations | Registrations **made** in the period (`registeredAt`), whatever their status now; confirmed/waitlisted/cancelled are the *current* status |
| Capacity utilisation | Σ min(confirmed, capacity) ÷ Σ capacity over events **held** (start in the period) in a seated status that have a capacity; events without capacity are counted separately and excluded |
| Events held (attendance) | Started, in a published/ongoing/completed status, attendance enabled |
| Checked in | Distinct students with a present/late record **and a confirmed registration** for those events |
| Late | Distinct students with ≥1 late check-in |
| Excused | Students whose only status is excused |
| Absent | Confirmed registrants of **ended** events with no check-in and no excuse |
| Pending | Same, for events still running (not yet absent) |
| Attendance rate | attended ÷ (registered − excused) over **ended** events; `null` if nothing to divide |
| Active participants | Distinct students with a confirmed/waitlisted registration made, or a check-in, in the period (in this college's events) |
| Participation rate | own-college active participants ÷ the college's active students |
| Repeat participants | Active in ≥2 different events |
| Certificates issued / revoked | by `issuedAt` / `revokedAt`; a reissue is a new issue plus a revocation. Revocation rate = of those issued in the period, the share revoked since |
| Points / badges | Achievements awarded in the period |
| AI requests | Provider calls with status success or error (refusals by limits are reported separately); tokens = input + output; “active students” is withheld below **3** |
| Notifications | In-app notification rows created (retained 180 days: older ranges are flagged **partial**) |
| Chat messages | Text/announcement messages not deleted; system notices excluded |

**Department filter.** For *event* facts (created/published/capacity) it means the **organising** department; for *people* facts (registrations, attendance, certificates, students) it means the **student's** department. AI and chat data carry no department/event, so those sections report themselves unavailable under such filters.

## 4. Tenant configuration, usage and limits
There is **no billing or plan model** in CampusX, so Slice 8 adds a plain per-college `TenantConfig` (created on first save) — no payments, no tiers.

| Limit | What is counted | Enforced where | Mechanism |
|---|---|---|---|
| `maxUsers` | active + pending + suspended accounts of the college | admin user creation; student self-registration into the college | transaction + per-tenant gate |
| `maxEvents` | events not cancelled | event creation | transaction + gate |
| `maxCertificates` | valid certificates | every new issue (single and bulk; reissues are net-zero and exempt) | transaction + gate (inside the issue transaction) |
| `maxAiRequestsPerMonth` | AI provider calls this UTC month | every AI feature request | atomic conditional counter, seeded from the real call log |

*Gate:* when a limit is set, the check and the insert run in one transaction that first writes the tenant's config document; concurrent creates of one tenant conflict on that write and are retried in turn, so the limit can never be exceeded by simultaneous requests (tested: 9 parallel creates against room for 3 → exactly 3). With no limit configured there is no transaction and no overhead.

*Informational only (cannot be limited):* confirmed registrations (seat capacity per event already applies) and active departments.
*Never silent:* lowering a limit below current usage keeps all data; the usage page shows “over limit” and only **new** records are refused. Independent students (no college) are never limited.

*Feature switches:* `ai` (every AI request refused), `certificates` (no new issue/reissue/auto-issue; existing certificates stay valid and verifiable), `studentAnalytics` (hides “My analytics”).

## 5. Platform administration
Tenant directory with search/status filter/pagination and usage; tenant detail (config, usage, people-by-role **counts**, 30-day activity); onboarding through the existing application + approval workflow (the administrator is invited by e-mail unless a password is given); status changes through the existing college approve/reject/suspend/reactivate endpoints (audited). `GET /ops/status` reports real checks without secrets.

## 6. Audit
Searchable, paginated, filterable by action prefix, actor, outcome, date, entity, and (platform) tenant or “platform-level only”. College administrators are confined to their college by the server whatever they send. Entries are append-only: no API route modifies them, and the model rejects `save`, `update*`, `replace*`, `delete*`, `findOneAnd*` and `bulkWrite`. Audit CSV export omits metadata. Production hardening: also withhold update/delete rights on `auditlogs` from the database user.

## 7. Exports
See API.md. CSV formula injection: every text cell beginning with `=`, `+`, `-`, `@`, TAB or CR is prefixed with `'` and quoted. Row cap `EXPORT_MAX_ROWS` (default 10 000) with `X-Export-Truncated`. Exports are generated from the same functions as the dashboards, so numbers match for equal filters. They contain counts, event titles and (tenant exports) college names — no student names/e-mails/message text. Audit export contains actor e-mails (needed to review who acted) but no metadata.

## 8. Indexes added (and why)
`events(collegeId, createdAt)`; `registrations(collegeId, registeredAt)` and `(registeredAt)`; `attendancerecords(collegeId, checkedInAt)` and `(checkedInAt)`; `certificates(collegeId, issuedAt)`, `(issuedAt)`, partial `(collegeId, revokedAt)`; `notifications(collegeId, createdAt)`; `messages(collegeId, createdAt)` and `(createdAt)`; unique `tenantconfigs(collegeId)`, unique `tenantusagecounters(collegeId, period)` + TTL. Each serves a period-based dashboard/overview query; the time-only ones serve platform-wide windows. Heavy queries are bounded by the 366-day cap, pagination, `$facet`/`$limit`, and a 30-second in-memory cache keyed by scope (`ANALYTICS_CACHE_SECONDS`).

## 9. Known limitations
* Event lifecycle metrics rely on `statusHistory`; events whose history was written outside the normal transition code (e.g. imported) will not appear in published/completed/cancelled counts.
* Attendance rates count students with a confirmed registration; students removed after attending drop out of both sides.
* Notification metrics cover only the last 180 days (retention); AI-log metrics the last 400 days.
* The analytics cache is per server process (with several instances, numbers can differ by up to the TTL).
* Ops “AI provider” is a configuration check, not a live call; there is no external uptime probe, queue or disk check because the application has none.
* Platform-wide windows over very large collections use the time-only indexes but are still aggregations; keep ranges short on very large installs.
* Slice 3 (Hackathon Arena) is incomplete and nothing here depends on it.
