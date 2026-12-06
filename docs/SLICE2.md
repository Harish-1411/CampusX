# Slice 2 — Advanced Event Management: design notes and changed files

## How the hard problems are solved

**Overbooking / concurrent registration.** Every seat is claimed with one *conditional atomic update* on the Event document inside a MongoDB transaction (`registration_open`, inside the window, `confirmedCount < capacity`, nobody queued ahead). If it matches nothing, the person is added to the waitlist with a second atomic update. All claims write the same Event document, so MongoDB's snapshot isolation turns concurrent attempts into write conflicts that are retried one after another. The unique `(eventId, userId)` index makes duplicate registrations impossible even for double-clicks. See `reserveSeat` in `server/src/modules/registrations/registrations.service.ts`.

**Waitlist promotion.** A cancellation (or removal, team change, capacity increase) frees seats and promotes the oldest waitlisted registrations (`registeredAt`, then `_id`) in the *same transaction*, so no one can sneak into a freed seat. Positions are computed from the queue, not stored. Re-registering after a cancellation goes to the back of the queue.

**Counters never drift.** `confirmedCount`/`waitlistCount` change only together with the registration documents in one transaction. The concurrency tests assert, after random interleavings, that the counters equal the real document counts, capacity is never exceeded, nobody waits while a seat is free, and no duplicates exist.

**Lifecycle.** The transition table lives in `shared/src/constants.ts`; each transition is a `findOneAndUpdate` conditioned on the current status, so concurrent or stale actions fail with `INVALID_TRANSITION` instead of corrupting state. Approval/rejection is restricted to the college admin; all other actions to the event's managers.

**Security (unchanged principles from Slice 1).** Tenant comes from the database-loaded user; event management uses `findScopedById` plus an ownership check (organizers only touch events they created or are assigned to; foreign access is an indistinguishable 404). Request schemas are strict (no client-supplied tenant, status, counters or ownership). One shared `checkEligibility()` decides both what the UI shows and what the server enforces. Join codes are only ever sent to the team leader; meeting links only to confirmed participants and managers.

**Team events.** Capacity counts *participants*; each member takes a seat. Joining by code or accepting an invitation registers the member in the same transaction as the team update (re-read inside the transaction, so the team maximum holds under races).

## New and changed files

### New (server)
- `server/src/modules/events/` — `events.service.ts`, `events.routes.ts`, `events.validation.ts`, `eligibility.ts`
- `server/src/modules/registrations/` — `registrations.service.ts`, `registrations.routes.ts`
- `server/src/modules/teams/` — `teams.service.ts`, `teams.routes.ts`
- `server/src/modules/notifications/notify.ts` — in-app notification + e-mail helper
- `server/src/utils/ids.ts`
- Tests: `events.test.ts` (32), `catalog.test.ts` (14), `registrations.test.ts` (36), `teams.test.ts` (23), `concurrency.test.ts` (6)

### Modified (server / shared)
- `shared/src/constants.ts` (lifecycle table, public statuses), `shared/src/permissions.ts` (event/registration/stats permissions)
- `server/src/models/event.model.ts` (+`rejectionReason`), `team.model.ts` (+`joinCode`, unique partial index)
- `server/src/middleware/authenticate.ts` (+`optionalAuth`), `server/src/routes.ts`, `server/src/modules/stats/stats.routes.ts`
- `server/src/scripts/seed.ts` (dev-only sample events), `server/tests/helpers.ts`, `server/tests/rbac.test.ts` (organizers now have a stats scope)

### New (client)
- Pages: `pages/public/Explore.tsx`, `pages/public/EventDetail.tsx`, `pages/dashboard/ManageEvents.tsx`, `EventForm.tsx`, `EventManage.tsx`, `MyRegistrations.tsx`, `MyTeams.tsx`
- `components/common/EventCard.tsx`, `lib/events.ts`

### Modified (client)
- `app/App.tsx` (routes), `layouts/PublicLayout.tsx` (nav), `lib/nav.ts`, `lib/api.ts`, `services/index.ts`, `types/api.ts`, `pages/dashboard/Overview.tsx` (organizer, admin and student dashboards), `pages/public/Home.tsx`

### Unchanged behaviour
All Slice 1 tests still pass unchanged except one intentional update: organizers now have an overview-stats scope (`rbac.test.ts`).

## Rules worth knowing
- Registration needs status `registration_open` *and* now within `[registrationOpensAt, registrationClosesAt]`.
- Organizers/admins cannot register (students only). Organizer-removed students cannot re-register; self-cancelled students can.
- After the event starts, registrations and teams are frozen for participants; organizers can still remove people.
- Cancelling an event cancels all registrations, disbands teams, zeroes counters and notifies everyone.
- Approved/published events allow only low-risk edits (description, venue, link, capacity, registration deadline…); materially changing an approved event is deliberately blocked.

## Known limitations
- Notifications are stored and e-mailed, but there is no in-app notification centre yet (Slice 5).
- No automatic status changes by date (e.g. published → registration open): organizers advance the lifecycle explicitly. Scheduled jobs come later.
- Catalogue search uses case-insensitive substring matching on title/tags/description, which is fine for thousands of events but should move to Atlas Search for very large catalogues.
- Banner images are URLs; file upload arrives with the storage integration.
- The UI was verified by type-check, production build and a scripted end-to-end journey against the live API, **not in a real browser**.
