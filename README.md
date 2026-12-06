# CampusX — Inter-College Events, Hackathons & Innovation Platform

Multi-tenant SaaS for colleges, organizers, judges and students.
**This repository contains Slice 1 (secure foundation), Slice 2 (advanced event management), Slice 4 (QR attendance), Slice 5 (real-time chat & notification centre), Slice 6 (AI career platform) and Slice 7 (certificates & gamification).** Slice 3 (Hackathon Arena: submissions, judging, leaderboard) is not implemented yet and is untouched.

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, TypeScript, Tailwind CSS, shadcn/ui-style components (Radix), React Router, TanStack Query, React Hook Form, Zod |
| Backend | Node.js, Express 4, TypeScript, Mongoose, JWT, Zod |
| Database | MongoDB (in-memory replica set for development, MongoDB Atlas via `MONGODB_URI`) |
| Realtime | Socket.IO (JWT-authenticated; polling fallback in the UI) |
| Tests | Vitest + Supertest against a real MongoDB replica set; Testing Library for the web client |

## Quick start (development)

Prerequisites: **Node.js 20 or newer** (22 LTS recommended). No MongoDB installation is needed.

```bash
npm install
cp .env.example .env        # Windows: copy .env.example .env
npm run dev                 # starts API on :5000 and the web app on :5173
```

Open <http://localhost:5173>. The API terminal prints the **demo accounts** (created only by the development seed). All demo accounts share the password `CampusX@Demo2026`.

The first run downloads a MongoDB binary (~100-300 MB, cached afterwards). Data lives in memory and is re-seeded on each start.

Full Windows walkthrough: [docs/WINDOWS_SETUP.md](docs/WINDOWS_SETUP.md).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | API + web app with hot reload |
| `npm test` | Server test suite (starts its own in-memory MongoDB) |
| `npm run test:client` | Web client test suite |
| `npm run test:all` | Server then client suites |
| `npm run typecheck` | Type-check server and client |
| `npm run build` | Production build of both (`server/dist`, `client/dist`) |
| `npm run bootstrap:admin` | Interactive creation of the first Super Admin (needs `MONGODB_URI`) |
| `npm run seed` | Seed demo data into a *development* external database (needs `MONGODB_URI` and `ALLOW_DEMO_SEED=true`) |

## Switching to MongoDB Atlas (no code changes)

1. In Atlas create a cluster, a database user, and allow your IP (Network Access).
2. In `.env` set `MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority` (and optionally `MONGODB_DB_NAME`).
3. Restart `npm run dev`. The log now says *connected (external MongoDB / Atlas)* and the in-memory database is no longer started.

With an external database nothing is seeded unless you ask for it, so create your first admin as described next.

## First admin bootstrap (secure)

There are **no built-in admin credentials**. Pick one of two ways:

**A. CLI (recommended).** With `MONGODB_URI` set: `npm run bootstrap:admin`. It prompts for name, e-mail and a hidden password.

**B. HTTP, one time.** Set a random `BOOTSTRAP_TOKEN` (≥ 32 chars) on the server, then:

```bash
curl -X POST $API/api/v1/auth/bootstrap \
  -H "Content-Type: application/json" -H "X-Bootstrap-Token: <token>" \
  -d '{"name":"Your Name","email":"you@college.edu","password":"A-Strong-Passw0rd"}'
```

Then **remove `BOOTSTRAP_TOKEN`** and redeploy. The endpoint is disabled (404) without a token, refuses wrong tokens (403, audited), and works exactly once even under concurrent requests (a partial unique index guarantees a single winner).

## What Slice 6 adds

**AI career platform** (students; sidebar group *AI & Career*, `/app/ai`): a **Career hub** dashboard; an **AI assistant** (streaming chat with history, search, rename/delete/clear, regenerate, copy, Markdown + code blocks, context from the student's profile, latest resume analysis and the events they may see); a **Resume analyzer** (PDF/DOCX upload with drag-and-drop, text extraction, completeness score, nine-category **ATS-style estimate**, extracted education/skills/experience/projects/certifications, grammar and formatting suggestions, history); a **Job-description matcher** (paste or upload, required vs preferred skills, match %, missing skills, honest keyword advice); a **Skills-gap dashboard** for eight career roles with progress tracking and learning goals; **Interview preparation** (technical / HR / scenario / coding / mixed, three difficulty levels, per-answer feedback, topic-wise analytics); a **Career roadmap** (week-by-week plan, ticked goals saved in MongoDB, history, next actions); and an **AI usage dashboard** (personal; aggregate-only for college admins).
**No fake AI.** Configure `AI_PROVIDER` + `AI_API_KEY` (Anthropic, OpenAI or any OpenAI-compatible server); without them every AI action reports "not configured". Scores, matching percentages and gap analysis are computed from the student's actual data; AI output is schema-validated and every claimed fact must appear in the resume ("grounding").
Security: owner + college isolation on every query, content-sniffed uploads with zip-bomb/macro/encryption checks, contact details and ID numbers masked before text reaches a provider, prompt-injection containment, atomic per-user daily quotas, secure file deletion, "delete all my AI data".
→ Setup, privacy model, full API and limitations: **[docs/AI.md](docs/AI.md)**.

## Node.js and dependency compatibility

The project declares `node >= 20.0.0`. Slice 6 adds **no dependency that raises that floor**:

| Package | Why | Engine | Notes |
|---|---|---|---|
| `pdfjs-dist` **4.10.38** (pinned exactly) | PDF text extraction | `>= 20` | Current 5.x/6.x need Node 20.16 / 22.13 / 24, and `unpdf` needs Node 24, so they were deliberately **not** used. 4.10.38 is above 4.2.67, which fixed the PDF.js arbitrary-JavaScript vulnerability (CVE-2024-4367); `isEvalSupported` is also disabled. Do not "upgrade" it without re-checking engines. |
| `mammoth` ^1.13 | DOCX text extraction | none declared | ≥ 1.11 contains the fix for its path-traversal advisory. |
| `react-markdown` ^10, `remark-gfm` ^4 (client) | Safe Markdown rendering | browser only | |
| `jszip` (server **dev** dependency) | builds real DOCX files for tests | — | |

AI providers are called with plain `fetch`, so no vendor SDK (and no SDK engine requirement) is involved.

Pre-existing, unchanged: `@zxing/library@0.23.0` (QR camera scanning, Slice 4) declares `node >= 24`, so `npm install` prints an `EBADENGINE` **warning** on Node 20/22. It is a browser-side library; install, type-check, tests and build all succeed on Node 22. `npm audit` also reports findings in dev-only tooling (vitest/vite/esbuild); none are in runtime dependencies added by Slice 6.

## What Slice 5 adds

**Messaging** (`/app/messages`): private chats (student ↔ student, student ↔ organizer), **event group chats** (created automatically when an event is published; only registered participants and the event's organizers/admin), and **college channels** (announcements, department, organizers, invite-only — created by college admins). Replies, edit/delete, emoji reactions, delivery + read receipts, typing indicators, online / last-seen, message search, image & document sharing with preview and download, mute / archive, unread counters, and moderation (report, mute member, remove member, audit log).
**Notification centre** (`/app/notifications`) extends the Slice 4 system (no second system): live push, categories (messages, events, attendance, teams, announcements, system), history with filters, mark-all-read, de-duplication and grouping of repeated chat notifications. **Preferences** (`/app/notifications/preferences`) are stored per user: per-category on/off and e-mail, instant vs daily-digest e-mail, sound, browser notifications, muted conversations, privacy (online status, last seen, read receipts).
Security: strict tenant isolation, access re-checked on every request and every socket join, content-sniffed uploads, sanitised plain-text messages, per-user REST and per-socket rate limits.
→ Full guide, API, socket events and limitations: **[docs/CHAT.md](docs/CHAT.md)**.

## What Slice 4 adds

**Smart QR attendance:** secure per-registration QR passes (HMAC-derived opaque tokens, only hashes stored, regenerate/revoke/expiry) · organizer **camera scanner** (start/stop, front/rear camera, permission handling, manual lookup fallback) · atomic, concurrency-safe **check-in/check-out** with duplicate and sequence protection · late/absent logic and configurable windows · **multi-day / multi-session** events · **live dashboard** over Socket.IO (college- and department-wise, chart, recent activity) · attendee management with audited **manual corrections** · CSV/PDF reports · student attendance portal · in-app **notification centre**. Design, API, security model, Windows camera testing (including HTTPS for phones) and the manual checklist are in [docs/ATTENDANCE.md](docs/ATTENDANCE.md). New env var: `QR_SECRET` (required in production).

## What Slice 2 adds

Event creation, editing, deletion and publishing · approval/rejection lifecycle with a server-enforced status machine · student registration with capacity control and **automatic waitlist promotion** · transactional, concurrency-safe seat allocation (no overbooking, no duplicates) · team creation, join codes and invitations · public **Explore Events** (search, filters, categories, sorting, pagination) and **Event Details** pages · organizer dashboard (events, registrations, waitlists, teams) · student *My registrations* / *My teams* · schedule-clash warnings · in-app + e-mail notifications for confirmations, waitlist promotions, invitations and approvals. See [docs/SLICE2.md](docs/SLICE2.md) for the design, [docs/MANUAL_TESTING.md](docs/MANUAL_TESTING.md) for the checklist.

## What's included in Slice 1

**Foundation:** npm-workspaces monorepo (`client`, `server`, `shared`), validated environment configuration, flexible DB layer (Atlas/in-memory), centralized error handling, request IDs, Helmet, restricted CORS, rate limiting, body-size limits.

**Data layer:** all 16 Mongoose models (User, College, Department, Event, Registration, Team, Session, AttendanceRecord, Submission, JudgeAssignment, Evaluation, Result, Certificate, Achievement, Notification, AuditLog) with relationships, validation and indexes. Uniqueness is enforced *in the database* for duplicate registrations, attendance, certificate numbers, verification codes, achievements/badges, team names, submissions and evaluations. Indexes are built before the server accepts traffic.

**Security:** bcrypt hashing, password policy, JWT access tokens (15 min) + rotating httpOnly refresh cookie with reuse detection, progressive account lock-out, uniform login errors, password reset (hashed single-use tokens, no enumeration), CSRF header on cookie endpoints, immediate revocation on suspension/role change/password change, authorization always read from the database (never from token claims), mass-assignment protection via strict schemas.

**RBAC & tenancy:** one permission catalogue (`shared/src/permissions.ts`) enforced by `requirePermission/requireRole` middleware; `scopeFilter / findScopedById / assertCollegeAccess` guarantee tenant isolation (cross-college access returns 404, indistinguishable from "does not exist"); privilege-escalation rules for user creation and role changes.

**Business modules:** authentication, college applications and approval workflow (transactional, atomic transitions), departments, user management, audit log, role-aware overview statistics from real data.

**Audit logging:** append-only (updates/deletes blocked), secrets redacted, logs auth events, authorization denials and all sensitive admin actions with tenant, actor, IP and request id.

**Frontend:** design system with the CampusX palette, public Home / Colleges / Login / Register / College application / Forgot & reset password pages, role-aware dashboard shell (collapsible sidebar, mobile drawer, breadcrumbs, user menu), and working pages for Overview, Colleges review, Departments, People, Audit log, College profile and My profile — all against the live API with loading, empty and error states.

## Known limitations (Slice 1)
_Slice 5 limitations (single-node presence, local file storage, browser push scope) are listed in [docs/CHAT.md](docs/CHAT.md#known-limitations--future-work)._


* Hackathon submissions/judging, QR attendance, certificates, passport, leaderboards, the in-app notification centre/Socket.IO, analytics and the judge dashboard are **later slices**. Their models already exist, are indexed and tested, but have no API yet.
* Event status does not change automatically by date; organizers advance the lifecycle explicitly (scheduled jobs come later).
* The UI was verified by type-checking and a production build, **not in a real browser** (no browser available in the build environment). Playwright end-to-end tests arrive with the later slices.
* E-mail is exercised through the built-in dev outbox; real SMTP delivery needs your credentials.
* Atlas itself was not reachable from the build environment; the identical code path was verified against an external MongoDB replica set via `MONGODB_URI`.
* Self-registered students are active immediately and choose their own college; college admins can suspend them. An approval/e-mail-domain verification step can be added if you need stricter control.
* Audit-log immutability is enforced at the application layer. For production, also restrict database user permissions (no update/delete on `auditlogs`).
* Hosting the frontend (Vercel) and API (Render) on different sites requires `COOKIE_SAMESITE=none`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`, `CLIENT_ORIGINS=<your Vercel URL>` and `VITE_API_URL=<your Render URL>/api/v1`.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/API.md](docs/API.md) · [docs/SLICE2.md](docs/SLICE2.md) · [docs/MANUAL_TESTING.md](docs/MANUAL_TESTING.md) · [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md)

## Slice 7 — Certificates & gamification
Verifiable PDF certificates (participation / completion) from verified attendance, public verification by QR/code, configurable points and badges, achievement profile and college leaderboards. Read [docs/CERTIFICATES_GAMIFICATION.md](docs/CERTIFICATES_GAMIFICATION.md); API in [docs/API.md](docs/API.md); manual walkthrough in [docs/MANUAL_TESTING.md](docs/MANUAL_TESTING.md) (section O). No new environment variables. Public verification links use the existing `APP_URL`.

## Slice 8 — Advanced analytics & SaaS administration
Analytics dashboards (college, platform, student), a platform administration area (tenant directory, onboarding, limits and feature switches, operational status), tenant usage vs limits enforced on the server, audited CSV reports, and a searchable audit log. Read [docs/ANALYTICS_AND_TENANCY.md](docs/ANALYTICS_AND_TENANCY.md); API in [docs/API.md](docs/API.md); manual walkthrough in [docs/MANUAL_TESTING.md](docs/MANUAL_TESTING.md) (section P); Windows notes in [docs/WINDOWS_SETUP.md](docs/WINDOWS_SETUP.md) (section 11). New optional variables: `ANALYTICS_CACHE_SECONDS`, `EXPORT_MAX_ROWS`. **Limits that use transactions need MongoDB as a replica set** (Atlas, or the in-memory test server) — the same requirement as registrations and certificates since earlier slices.
