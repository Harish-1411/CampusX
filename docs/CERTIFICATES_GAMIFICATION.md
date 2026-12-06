# Slice 7 — Certificates & Gamification

Built on top of Slices 1, 2, 4, 5 and 6. Nothing from earlier slices was replaced. Slice 3 (Hackathon Arena) is still **not** implemented and nothing here depends on it (see *Dependencies and limitations*).

## 1. Certificates

### Lifecycle
1. **Configure** (organizer of the event, or college admin): *Event → Certificates*. One template per event and type (`participation`, `completion`) with title, wording (`{{recipient}}`, `{{event}}`, `{{college}}`, `{{date}}`), signatory, footer, accent colour and **eligibility rules**. Until saved, built-in defaults apply. A live preview and a watermarked **sample PDF** are available.
2. **Eligibility** is computed on the server from existing records only:
   - a **confirmed registration**, and
   - the event is **completed** (`completed`, `results_published` or `certificates_issued`), and
   - if the template requires attendance: **verified attendance records** (status `present`, or `late` when the template counts late arrivals) written by staff check-ins / QR scans. `absent` and `excused` never count. Rules: minimum attendance % of the event's sessions and a minimum number of sessions.
   Defaults: participation = ≥1 session; completion = ≥75% of sessions. A template may turn attendance off (then registration + completed event is enough).
3. **Issue**: one student, a selection, or *all eligible*. Also optionally **automatic** when the event is marked completed (template flag `autoIssue`, system actor).
4. **Download / verify**: holders see their certificates under *My certificates* (preview, PDF). Anyone can verify at `/verify/<code>`.
5. **Revoke** (reason ≥5 chars; organizer for their events, college admin for all). **Reissue** (college admin only): revokes the old certificate and creates a new one (new number and code, version+1, linked by `supersedes`, current student/event/college names).

### Identifiers
- **Certificate number**: `CX-<year>-<COLLEGECODE>-<6-digit sequence>`, from an atomic per-college-per-year counter (`Counter` collection). Gaps are possible, repeats are not. Numbers are readable by humans and **are not usable for lookup**.
- **Verification code**: 16 random bytes, base64url (22 chars), unique index. It is the only key the public endpoint accepts.

### Duplicate prevention and races
`Certificate` has a **partial unique index** on `(eventId, userId, type)` where `status = 'valid'`. Any number of parallel requests produce exactly one valid certificate; the rest report `already_issued`. After a revocation a fresh certificate can be issued. Revocation is a single conditional update (`status: 'valid'` → `revoked`), so parallel revokes succeed once. Issue + audit entry (+ revocation of the superseded certificate on reissue) commit in one transaction.

### PDF generation and status
`generation.status` is `pending → ready | failed` (with attempts, byte length and SHA-256). The PDF is rendered with `pdfkit` from the **stored snapshot** (name, event, college, wording, signatory, accent colour), so it never changes retroactively, and is **not stored on disk**. Rendering is deterministic (fixed creation date) so the checksum is stable. A failed generation leaves the certificate valid; the next download retries. The QR code in the PDF is vector and encodes `APP_URL/verify/<code>`.
Limitation: the built-in PDF fonts only cover Latin-1; other scripts are replaced with `?` in the PDF (the on-screen preview shows the real name).

### Who sees what
| Actor | Can |
|---|---|
| Student | list/view/download **own** certificates only (404 for anyone else's) |
| Organizer | templates, eligibility, issue, list, revoke — only for events they created/are assigned to |
| College admin | everything above for the whole college, plus reissue |
| Super admin | read-only list/detail/report across colleges (no issue/revoke) |
| Judge | nothing |
| Anyone | public verification by code |

Revoked certificates cannot be downloaded (409) and always verify as revoked.

### Public verification (`GET /api/v1/public/certificates/verify/:code`)
- `valid` → number, type, title, holder name, event, college, issue date. Nothing else (no e-mail, roll number, ids, basis, history).
- `revoked` → number, college, revoked date, generic message. **No holder, no reason.**
- unknown or malformed code → identical `404 CERTIFICATE_NOT_FOUND`.
- no listing/search, not discoverable by number/id/name; per-IP rate limit (30/min, `verify` limiter); `Cache-Control: no-store`.
- Verification is intentionally **global, not tenant-scoped** (a verifier is by definition outside the issuing college). Cross-tenant isolation applies to the *management* API, which returns 404 for other colleges' certificates.

## 2. Points, badges, leaderboards

### Where points come from (the catalogue)
Only activities CampusX can verify itself; colleges can change points, a lifetime cap, and switch rules off — they cannot invent new ones.

| Rule | Verified by | Default | Cap |
|---|---|---|---|
| `attendance_verified` | present/late attendance record (staff check-in), once per event | 10 | – |
| `event_completion` | event finished + ≥75% of sessions attended, once per event | 20 | – |
| `certificate_earned` | a valid certificate, once per event+type (reissues don't pay again) | 15 | – |
| `career_resume_analysis` | completed Slice 6 resume analysis (oldest first) | 10 | 3 |
| `career_interview_completed` | completed interview with ≥ half the questions answered | 15 | 5 |
| `career_roadmap_created` | first roadmap | 10 | 1 |
| `career_job_match` | completed job match | 5 | 3 |

Rules are per college and apply to that college's students (students without a college use the defaults, earn points, but are on no leaderboard and get no badges). The *How points work* tab shows students the live rules.

### Idempotent, race-safe awarding (`awardPoints`)
- No client endpoint awards points. Awards are triggered by server events (verified check-in, event completion, certificate issue) and by an idempotent **refresh** that re-derives awards from verified records (`POST /gamification/me/refresh`, run when a student opens *Points & badges*; organizers can run `POST /gamification/events/:id/sync`).
- Idempotency key `(userId, ruleKey:activityRef)` under a **unique index**; replays and concurrent requests award once.
- Lifetime caps use numbered **slots** under a unique index `(userId, ruleKey, capSlot)`, so a cap cannot be exceeded even by parallel requests.
- The ledger row and the user's running total (`User.points`) commit in **one transaction**.
- Only active students earn points.

### Badges
Per-college `BadgeDefinition` (name, description, icon, criteria, active). Metrics: total points, events attended (from attendance records), certificates held, completed activities of one kind. Six defaults are seeded lazily per college; admins create/edit/deactivate (never delete). Awarding is idempotent (`(userId, badge)` unique), records **when and why** (`reason`), writes an audit entry and sends one `achievement_earned` notification.

### Leaderboards
`GET /gamification/leaderboard?period=all_time|monthly|event`.
- Scope: the viewer's college (super admin chooses a college). Ranking uses the **students' current college** and `active` accounts.
- Points are summed from the verified ledger. **Standard competition ranking** (1, 2, 2, 4). Within a rank: whoever reached the total **earlier** (older most-recent award) first, then by id — fully deterministic. Paginated; the viewer's own row is always returned as `me`.
- Monthly = calendar month in **UTC** (`month=YYYY-MM`).
- Event leaderboard: points earned at that event. Visible to staff who manage it, super admin, and **confirmed participants**; anyone else gets 404.
- Privacy: students choose *visible* or *anonymous* (`PATCH /gamification/me/settings`). Anonymous students appear as "Anonymous student" (no name, department, college) to other students, but see themselves; staff of the college see real names (flagged). E-mail, roll number, phone and ids are never returned to students.

## 3. Integration points
| Existing module | Slice 7 usage |
|---|---|
| Events | `loadManaged`/`canManage` for access; completion hook (`onEventCompleted`) |
| Registrations | confirmed registration = eligibility base; event-leaderboard participants |
| Attendance | verified records are the only attendance source; hook after committed check-ins |
| Notifications | `notify()` with dedupe keys; new types `certificate_issued`, `certificate_revoked`, `achievement_earned` (all filed under the existing **Events** category, so existing preferences apply) |
| Audit | `recordAudit()`; new `actionPrefix` filter on `GET /audit-logs` |
| Slice 6 | completed resume analyses / interviews / roadmaps / job matches feed career points |

Audit actions: `certificate.template.create|update`, `certificate.issue`, `certificate.issue.bulk`, `certificate.issue.auto`, `certificate.revoke`, `certificate.reissue` (also `outcome: denied`), `certificate.download`, `gamification.rule.update`, `gamification.badge.create|update|activate|deactivate|awarded`, `gamification.event.sync`. Public verifications are **not** audited (unauthenticated, high volume); they are rate limited instead.

## 4. Data model changes
- **Extended** `Certificate` (type `completion`; `bodyText`, `accentColor`, `templateId`, `basis`, `generation`; extra indexes), `Achievement` (`badge` is free-form; `badgeId`, `ruleKey`, `reason`, `capSlot`; extra indexes), `User.leaderboardVisibility`, `Notification` types.
- **New** `CertificateTemplate`, `PointRule`, `BadgeDefinition`, `Counter`.
- Indexes are declared on the schemas and built at startup by the project's existing `ensureIndexes()` (`model.init()` for every registered model, also run by `seed` and `bootstrap:admin`); no separate migration script is needed. The extra `Achievement` unique index is partial (`capSlot` numeric), so existing rows are unaffected.

## 5. Dependencies and limitations (honest list)
- **Slice 3 not implemented**: winner / runner-up / merit certificates and result-based points are *not* offered. The schema still contains those legacy types, but no Slice 7 endpoint issues them.
- Event status `certificates_issued` (Slice 3 lifecycle) is not triggered by Slice 7; issuing works from `completed`.
- **Revoking a certificate does not claw back** the points or badge it earned (the ledger is append-only). Corrections to attendance after points were paid likewise do not reverse points.
- Awards are computed after commit in the background; if the process dies in between, the next *refresh* (or event sync) pays what is owed.
- Non-Latin names are shown as `?` in PDFs (built-in fonts).
- Super admins are read-only for certificates and cannot see a college's award history (admin-only, per college).
- Leaderboard ranking aggregates per request; fine for college-sized populations, would need a materialised view for very large ones.
- No e-mail/PDF attachment of certificates; e-mail uses the existing notification e-mail channel (links to the app).
