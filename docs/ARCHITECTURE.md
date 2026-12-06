# Architecture (Slice 1)

```
campusx/
├── shared/           role, permission & password-policy constants used by both sides (TypeScript source, bundled)
├── server/src/
│   ├── config/       env.ts (validated env), db.ts (Atlas / in-memory, transactions)
│   ├── middleware/   authenticate · rbac · validate · rateLimit · errorHandler · requestId
│   ├── models/       the 16 Mongoose models (+ index.ts)
│   ├── modules/      auth · colleges · departments · users · audit · stats   (routes → validation → service)
│   ├── utils/        tenant.ts (isolation helpers), tokens, crypto, mailer, errors, pagination
│   ├── scripts/      seed (dev only), bootstrap-admin CLI
│   └── app.ts / server.ts
└── client/src/       app (router, guards) · layouts · pages · components(ui, common) · features/auth · services · lib
```

## Request pipeline
`requestId → helmet → CORS allow-list → rate limit → JSON (100 kB) → cookies → router → validate(zod, strict) → authenticate → requirePermission → service → audit → response`; any error flows to the central handler, which returns `{ success:false, error:{code,message,details?}, requestId }`.

## Security model
* **Identity is read from the database on every request.** The JWT only carries `sub` and a token version; role, college and status are never trusted from the token, so suspensions, role changes and college suspensions apply immediately.
* **Tenant isolation:** `scopeFilter(auth, filter)` appends `collegeId` *last* for non-platform users, so no client value can override it. Single-record access uses `findScopedById`; foreign-tenant ids yield 404.
* **Never trust the client:** request schemas are `.strict()`; role, collegeId, status, points and ownership cannot be supplied.
* **Privilege escalation:** `ASSIGNABLE_ROLES` limits who can create/assign which roles; nobody can change their own role or suspend themselves.
* **Sessions:** 15-minute access token (memory only in the browser) + 7-day rotating refresh token in an httpOnly cookie scoped to `/api/v1/auth`; only SHA-256 hashes are stored; re-use of a rotated token revokes all sessions.
* **Transactions** wrap multi-document changes (college application, review) and include their audit entry.

## Adding a module in a later slice
1. Create `modules/<name>/{routes,controller?,service,validation}.ts`.
2. Add permissions to `shared/src/permissions.ts`.
3. Scope every query with `scopeFilter` / `findScopedById`; call `recordAudit` for sensitive actions.
4. Mount the router in `server/src/routes.ts`; add tests next to the existing suites (see `tenant-isolation.test.ts` for the isolation pattern).

## Slice 5 additions (chat & notifications)
* `server/src/modules/chat/` — `chat.access.ts` (the single authorisation policy), `messages.service.ts`, `conversations.service.ts`, `attachments.service.ts`, `moderation.service.ts`, `presence.service.ts`, `chat.hooks.ts` (called by events/registrations after their transactions commit), `chat.sanitize.ts`, `chat.files.ts` (content sniffing), `chat.storage.ts` (the only module that touches the disk).
* `server/src/realtime/chatSocket.ts` registers chat handlers on the existing Socket.IO server; `bus.ts` gained dependency-free room helpers.
* `modules/notifications/` keeps the Slice 4 `notify()` entry point; it now consults `NotificationPreference`, de-duplicates and coalesces. `modules/events/manage.ts` holds `canManage` (extracted, unchanged behaviour) so chat can reuse it without an import cycle.
* Client: `client/src/features/chat/` (inbox, window, composer, panels), `features/notifications/` (bell, centre, preferences), `lib/chat*.ts` (API, ephemeral store). `ChatRealtime` (mounted in the dashboard layout) turns socket pushes into query-cache updates.
* Full description: [CHAT.md](CHAT.md).

## Slice 7 modules
`server/src/modules/certificates` (templates, eligibility, issue/revoke/reissue, PDF, public verify) and `server/src/modules/gamification` (rules/badges, award engine, sync, hooks, profile, leaderboard, reports). Shared rules (eligibility evaluation, point-rule catalogue, badge criteria) live in `shared/src/gamification.ts`. Hooks are called *after* the attendance/event transaction commits and are idempotent (`gamification/hooks.ts`, tracked by `tracker.ts` so shutdown and tests can wait for them). Details: [CERTIFICATES_GAMIFICATION.md](CERTIFICATES_GAMIFICATION.md).
