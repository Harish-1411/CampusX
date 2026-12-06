# CampusX — Slices 1 & 2 Test Results

Executed on 2026-11-13 11:15 UTC with `npm test` (Vitest 5 + Supertest) against a real MongoDB 8.3 single-node replica set (transactions enabled).
Type-checks pass for server and client; `npm run build` succeeds for both; `npm audit --omit=dev` reports 0 vulnerabilities (1 low-severity finding remains in dev tooling: esbuild dev server on Windows).
Slice 2 additionally ran a scripted end-to-end journey (24 checks) against the live API with the seeded accounts.

```
 RUN  v5.1.0 /home/claude/campusx/server
 ✓ tests/concurrency.test.ts > concurrent registration > never overbooks: 30 simultaneous registrants for 5 seats 5509ms
 ✓ tests/concurrency.test.ts > concurrent registration > a single student double-clicking creates exactly one registration 188ms
 ✓ tests/concurrency.test.ts > concurrent registration > the last seat goes to exactly one of many simultaneous registrants 932ms
 ✓ tests/concurrency.test.ts > concurrent registration > stays consistent while cancellations and new registrations race 1519ms
 ✓ tests/concurrency.test.ts > concurrent registration > concurrent capacity increase and registrations keep the counters exact 625ms
 ✓ tests/concurrency.test.ts > concurrent registration > registering is rejected consistently when the event is cancelled mid-flight 259ms
 ✓ tests/teams.test.ts > creating a team > registers the leader, returns the join code to the leader, and starts as "forming" 96ms
 ✓ tests/teams.test.ts > creating a team > is only for team events, eligible students, and unique team names 263ms
 ✓ tests/teams.test.ts > creating a team > cannot create a second team (or register again) for the same event 73ms
 ✓ tests/teams.test.ts > creating a team > validates its input strictly 69ms
 ✓ tests/teams.test.ts > creating a team > a leader creating a team in a full event is waitlisted 123ms
 ✓ tests/teams.test.ts > joining with a code > registers the joiner, flips the team to "ready" and respects the maximum size 270ms
 ✓ tests/teams.test.ts > joining with a code > rejects wrong codes, double joins, people already registered elsewhere and ineligible students 316ms
 ✓ tests/teams.test.ts > joining with a code > puts joiners on the waitlist when the event is full 159ms
 ✓ tests/teams.test.ts > joining with a code > exactly one of many simultaneous joiners gets the last team place 453ms
 ✓ tests/teams.test.ts > joining with a code > only the leader ever receives the join code 198ms
 ✓ tests/teams.test.ts > invitations > invite → notify by e-mail → accept → registered 153ms
 ✓ tests/teams.test.ts > invitations > decline leaves no registration and allows a later re-invite 144ms
 ✓ tests/teams.test.ts > invitations > only the leader can invite; unknown, non-student, ineligible, duplicate and already-registered targets are refused 303ms
 ✓ tests/teams.test.ts > invitations > cannot accept someone else's invitation or one that does not exist 192ms
 ✓ tests/teams.test.ts > leaving, removing and disbanding > a member can leave: registration cancelled, team drops back to forming below the minimum, waitlist promoted 286ms
 ✓ tests/teams.test.ts > leaving, removing and disbanding > the leader cannot leave, and registrations that belong to a team cannot be cancelled directly 160ms
 ✓ tests/teams.test.ts > leaving, removing and disbanding > the leader can remove a member, who then cannot rejoin by code but can be re-invited 299ms
 ✓ tests/teams.test.ts > leaving, removing and disbanding > disbanding cancels every registration, kills the code and promotes the waitlist once 389ms
 ✓ tests/teams.test.ts > leaving, removing and disbanding > team membership is frozen once the event has started 186ms
 ✓ tests/teams.test.ts > team visibility and organizer management > only members and the event's own organizers can read a team 156ms
 ✓ tests/teams.test.ts > team visibility and organizer management > organizers can list the teams of their event, and nobody else can 175ms
 ✓ tests/teams.test.ts > team visibility and organizer management > removing a member's registration updates the team; removing the leader disbands it 244ms
 ✓ tests/teams.test.ts > team visibility and organizer management > individual registration of a student who is also invited elsewhere does not double-count 113ms
 ✓ tests/events.test.ts > creating events > creates a draft whose tenant, creator and counters come from the server 31ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "collegeId" (mass assignment) 12ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "status" (mass assignment) 7ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "confirmedCount" (mass assignment) 6ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "waitlistCount" (mass assignment) 8ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "createdBy" (mass assignment) 5ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "approvedBy" (mass assignment) 14ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "slug" (mass assignment) 10ms
 ✓ tests/events.test.ts > creating events > rejects client-supplied "statusHistory" (mass assignment) 6ms
 ✓ tests/events.test.ts > creating events > validates dates, capacity, enums and URLs 86ms
 ✓ tests/events.test.ts > creating events > forces individual events to a 1-person team size and keeps team settings for team events 31ms
 ✓ tests/events.test.ts > creating events > is limited to organizers and college admins 91ms
 ✓ tests/events.test.ts > creating events > validates related records belong to the same college 80ms
 ✓ tests/events.test.ts > listing and ownership > organizers see only their own / assigned events; admins see the whole college; tenants never mix 257ms
 ✓ tests/events.test.ts > listing and ownership > filters by status, category and title, and paginates 286ms
 ✓ tests/events.test.ts > listing and ownership > hides events of other colleges and of other organizers (404, identical to a missing event) 324ms
 ✓ tests/events.test.ts > editing rules > draft and rejected events are fully editable 43ms
 ✓ tests/events.test.ts > editing rules > validates the merged schedule and rejects unknown or forbidden fields 48ms
 ✓ tests/events.test.ts > editing rules > locks editing while pending approval and restricts fields after approval 83ms
 ✓ tests/events.test.ts > editing rules > ongoing and completed events cannot be edited 10ms
 ✓ tests/events.test.ts > approval lifecycle > walks the full path: submit → approve → publish → open registration → start → complete 176ms
 ✓ tests/events.test.ts > approval lifecycle > only a college admin of the same college can approve or reject 103ms
 ✓ tests/events.test.ts > approval lifecycle > rejection needs a reason, is visible to the organizer, and the event can be fixed and resubmitted 126ms
 ✓ tests/events.test.ts > approval lifecycle > allows withdrawing a submission 42ms
 ✓ tests/events.test.ts > approval lifecycle > rejects every out-of-order transition with 409 INVALID_TRANSITION 95ms
 ✓ tests/events.test.ts > approval lifecycle > two simultaneous approvals: exactly one wins 74ms
 ✓ tests/events.test.ts > approval lifecycle > refuses to submit incomplete events and lists what is missing 50ms
 ✓ tests/events.test.ts > approval lifecycle > cannot publish once the registration deadline has passed 10ms
 ✓ tests/events.test.ts > deleting events > deletes drafts and rejected events only, with an audit record 131ms
 ✓ tests/events.test.ts > cancelling events > cancels registrations and teams, resets counters and notifies participants 321ms
 ✓ tests/events.test.ts > cancelling events > can cancel from any pre-completion status but not from completed or cancelled 166ms
 ✓ tests/events.test.ts > organizer / admin overview statistics > reports real per-organizer numbers and the admin events summary 341ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > anonymous 3ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > non-student 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > not open 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > not started 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > closed 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > own college 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > other college, externals off 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > other college, externals on 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > no college, externals on 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > no college, externals off 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > listed college 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > unlisted college (list beats allowExternal) 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > private, other college 0ms
 ✓ tests/registrations.test.ts > eligibility rules (unit) > private, own college 0ms
 ✓ tests/registrations.test.ts > registering > confirms a student, increments the counter, audits and e-mails them 85ms
 ✓ tests/registrations.test.ts > registering > prevents duplicate registrations 85ms
 ✓ tests/registrations.test.ts > registering > only students may register, and the body is strictly validated 140ms
 ✓ tests/registrations.test.ts > registering > enforces the registration window and event status 97ms
 ✓ tests/registrations.test.ts > registering > applies the college eligibility rules on the server 294ms
 ✓ tests/registrations.test.ts > registering > records the participant college separately from the organising college 56ms
 ✓ tests/registrations.test.ts > registering > refuses individual registration for team events 58ms
 ✓ tests/registrations.test.ts > registering > warns about overlapping events without blocking the registration 200ms
 ✓ tests/registrations.test.ts > capacity and waitlist > confirms up to capacity then waitlists in order 263ms
 ✓ tests/registrations.test.ts > capacity and waitlist > promotes the oldest waitlisted person (FIFO) when a confirmed seat is cancelled, and tells them 381ms
 ✓ tests/registrations.test.ts > capacity and waitlist > cancelling a waitlisted registration frees no seat and shifts the queue 209ms
 ✓ tests/registrations.test.ts > capacity and waitlist > cancelling twice is rejected and the counters stay exact 78ms
 ✓ tests/registrations.test.ts > capacity and waitlist > lets a cancelled student register again, at the back of the queue 158ms
 ✓ tests/registrations.test.ts > capacity and waitlist > unlimited events never waitlist 185ms
 ✓ tests/registrations.test.ts > capacity and waitlist > raising or removing the capacity promotes the waitlist; lowering it below the confirmed count is refused 390ms
 ✓ tests/registrations.test.ts > capacity and waitlist > blocks cancellation once the event has started, and protects other people's registrations 100ms
 ✓ tests/registrations.test.ts > capacity and waitlist > audits registration and cancellation 92ms
 ✓ tests/registrations.test.ts > my registrations > lists only my own registrations with event details and waitlist position 137ms
 ✓ tests/registrations.test.ts > organizer registration management > lists registrations with status summary, waitlist positions, search and pagination 121ms
 ✓ tests/registrations.test.ts > organizer registration management > is invisible to students, other organizers and other colleges 53ms
 ✓ tests/registrations.test.ts > organizer registration management > removing a registration rejects it, promotes the waitlist, tells the student and blocks re-registration 133ms
 ✓ tests/registrations.test.ts > organizer registration management > cannot remove registrations through another college or another event 37ms
 ✓ tests/catalog.test.ts > catalogue visibility > shows published, open, ongoing and completed events only — never drafts, pending, approved, rejected or cancelled 117ms
 ✓ tests/catalog.test.ts > catalogue visibility > keeps private events inside the organising college 210ms
 ✓ tests/catalog.test.ts > catalogue visibility > treats an invalid or expired token as anonymous instead of failing 7ms
 ✓ tests/catalog.test.ts > catalogue visibility > exposes no internal fields 38ms
 ✓ tests/catalog.test.ts > search, filters, sorting and pagination > searches titles, tags and descriptions, case-insensitively and literally 64ms
 ✓ tests/catalog.test.ts > search, filters, sorting and pagination > filters by category (single and comma-separated), mode, participation type and college 40ms
 ✓ tests/catalog.test.ts > search, filters, sorting and pagination > handles the time window: current by default, past on request, and date ranges 46ms
 ✓ tests/catalog.test.ts > search, filters, sorting and pagination > filters to events that are open for registration right now 7ms
 ✓ tests/catalog.test.ts > search, filters, sorting and pagination > sorts by start date, closing soon and newest, with stable pagination 33ms
 ✓ tests/catalog.test.ts > search, filters, sorting and pagination > rejects malformed or hostile filters 24ms
 ✓ tests/catalog.test.ts > event details > can be fetched by slug or id and reports seats left 23ms
 ✓ tests/catalog.test.ts > event details > shares the meeting link only with confirmed registrants and organizers 326ms
 ✓ tests/catalog.test.ts > event details > tells each viewer what they can do 239ms
 ✓ tests/catalog.test.ts > event details > covers an independent student and a college that is not in a restricted list 123ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > get /users -> 401 without a token 5ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > post /users -> 401 without a token 3ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > get /departments -> 401 without a token 2ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > post /departments -> 401 without a token 4ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > get /colleges -> 401 without a token 3ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > get /audit-logs -> 401 without a token 2ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > get /stats/overview -> 401 without a token 3ms
 ✓ tests/rbac.test.ts > authentication is required everywhere > get /auth/me -> 401 without a token 2ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > list users is forbidden for student 13ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > create user is forbidden for student 9ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > create department is forbidden for student 8ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > read audit logs is forbidden for student 7ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > list all colleges is forbidden for student 8ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > overview stats is forbidden for student 8ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > list users is forbidden for organizer 8ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > create user is forbidden for organizer 16ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > create department is forbidden for organizer 14ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > read audit logs is forbidden for organizer 6ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > list all colleges is forbidden for organizer 9ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > list users is forbidden for judge 8ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > create user is forbidden for judge 7ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > create department is forbidden for judge 18ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > read audit logs is forbidden for judge 5ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > list all colleges is forbidden for judge 14ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > overview stats is forbidden for judge 8ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > college admin cannot use platform-level college administration 35ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > super admin does not manage a single college's departments or hold tenant-bound capabilities 7ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > every role can read its own college departments, super admin can read all 54ms
 ✓ tests/rbac.test.ts > role permission matrix (enforced on the server) > records denied attempts in the audit trail 11ms
 ✓ tests/rbac.test.ts > organizer stats scope > organizers get an organizer-scoped overview, never platform or college totals 12ms
 ✓ tests/rbac.test.ts > privilege escalation protection > college admin cannot create super admins or other college admins 19ms
 ✓ tests/rbac.test.ts > privilege escalation protection > college admin can create organizers, judges and students in their own college only 15ms
 ✓ tests/rbac.test.ts > privilege escalation protection > college admin cannot choose the college of a new user 170ms
 ✓ tests/rbac.test.ts > privilege escalation protection > super admin must name a college for non-super users, and may create other roles 31ms
 ✓ tests/rbac.test.ts > privilege escalation protection > college admin cannot promote anyone to college admin or touch other admins 57ms
 ✓ tests/rbac.test.ts > privilege escalation protection > nobody can change their own role or suspend themselves 16ms
 ✓ tests/rbac.test.ts > privilege escalation protection > super admin roles cannot be changed through the role endpoint 41ms
 ✓ tests/rbac.test.ts > privilege escalation protection > profile update rejects "role" (mass assignment) 6ms
 ✓ tests/rbac.test.ts > privilege escalation protection > profile update rejects "collegeId" (mass assignment) 4ms
 ✓ tests/rbac.test.ts > privilege escalation protection > profile update rejects "points" (mass assignment) 5ms
 ✓ tests/rbac.test.ts > privilege escalation protection > profile update rejects "status" (mass assignment) 4ms
 ✓ tests/rbac.test.ts > privilege escalation protection > profile update rejects "email" (mass assignment) 8ms
 ✓ tests/rbac.test.ts > privilege escalation protection > profile update rejects "isBootstrapAdmin" (mass assignment) 5ms
 ✓ tests/rbac.test.ts > privilege escalation protection > students can update their own profile within safe limits 26ms
 ✓ tests/rbac.test.ts > immediate effect of account changes > suspending a user kills their existing access token at once 125ms
 ✓ tests/rbac.test.ts > immediate effect of account changes > changing a role forces re-authentication and the new permissions apply 78ms
 ✓ tests/rbac.test.ts > immediate effect of account changes > invitation flow: user created without a password receives an e-mail and sets their own 143ms
 ✓ tests/auth.test.ts > health > reports ok when the database is connected 23ms
 ✓ tests/auth.test.ts > health > sets security headers and hides the framework 5ms
 ✓ tests/auth.test.ts > registration > creates a student, returns tokens and never leaks secrets 65ms
 ✓ tests/auth.test.ts > registration > rejects client-supplied privileged field "role" (mass-assignment / privilege escalation) 5ms
 ✓ tests/auth.test.ts > registration > rejects client-supplied privileged field "status" (mass-assignment / privilege escalation) 4ms
 ✓ tests/auth.test.ts > registration > rejects client-supplied privileged field "points" (mass-assignment / privilege escalation) 3ms
 ✓ tests/auth.test.ts > registration > rejects client-supplied privileged field "isBootstrapAdmin" (mass-assignment / privilege escalation) 3ms
 ✓ tests/auth.test.ts > registration > enforces the password policy 13ms
 ✓ tests/auth.test.ts > registration > rejects duplicate e-mail addresses regardless of case 28ms
 ✓ tests/auth.test.ts > registration > only allows registering into active colleges and their own departments 62ms
 ✓ tests/auth.test.ts > login > signs in with valid credentials 30ms
 ✓ tests/auth.test.ts > login > gives an identical response for a wrong password and an unknown e-mail (no enumeration) 26ms
 ✓ tests/auth.test.ts > login > locks the account after too many failures, even for the correct password 118ms
 ✓ tests/auth.test.ts > login > blocks suspended and pending accounts 39ms
 ✓ tests/auth.test.ts > login > blocks users of a suspended college 24ms
 ✓ tests/auth.test.ts > login > rejects malformed payloads 9ms
 ✓ tests/auth.test.ts > access tokens > requires a bearer token 11ms
 ✓ tests/auth.test.ts > access tokens > rejects tokens signed with another secret, expired tokens and alg=none tokens 15ms
 ✓ tests/auth.test.ts > access tokens > ignores role / college claims inside a token (authorisation always comes from the database) 19ms
 ✓ tests/auth.test.ts > access tokens > returns the current user with their college 115ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > rotates the refresh token on every use 83ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > requires the custom client header (CSRF defence) 23ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > detects refresh-token reuse and revokes every session of the user 68ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > logout invalidates the refresh token 38ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > logout-all revokes access tokens and refresh tokens everywhere 58ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > expires refresh tokens 36ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > does not refresh sessions of suspended users 31ms
 ✓ tests/auth.test.ts > refresh tokens & sessions > stores only hashes of refresh tokens 23ms
 ✓ tests/auth.test.ts > password change > requires the current password and revokes older sessions 117ms
 ✓ tests/auth.test.ts > password reset > answers identically for known and unknown e-mail addresses 21ms
 ✓ tests/auth.test.ts > password reset > resets the password once, then invalidates the token and all sessions 86ms
 ✓ tests/auth.test.ts > password reset > rejects expired reset tokens and stores only the hash 49ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > lists only the caller's own departments, ignoring a collegeId override 34ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > organizer of college A cannot read a department of college B (404) 13ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > judge of college A cannot read a department of college B (404) 7ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > student of college A cannot read a department of college B (404) 7ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > college A admin cannot read, modify or archive a department of college B 35ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > a new department always lands in the creator's college; an explicit collegeId is rejected 20ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > the same department code can exist in different colleges but not twice in one 35ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — departments > a head of department must belong to the same college 12ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — users > lists only users of the caller's own college, even with a spoofed collegeId filter 44ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — users > does not reveal or alter users of another college 61ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — users > a 404 for another tenant is indistinguishable from a 404 for a non-existent id (no existence oracle) 12ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — users > a department from another college cannot be assigned to a user 40ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — users > super admin sees every college and can narrow by collegeId 58ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — college profile, audit logs, stats > a college admin can read and edit only their own college 51ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — college profile, audit logs, stats > students and staff can read their own college but not another 53ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — college profile, audit logs, stats > only a platform admin may rename a college or change its code 29ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — college profile, audit logs, stats > audit logs are confined to the caller's college 101ms
 ✓ tests/tenant-isolation.test.ts > cross-college isolation — college profile, audit logs, stats > stats only count the caller's own tenant 39ms
 ✓ tests/tenant-isolation.test.ts > tenant lifecycle effects > suspending a college cuts off all its users immediately, without affecting others 279ms
 ✓ tests/tenant-isolation.test.ts > tenant lifecycle effects > external students (no college) cannot access any tenant data 33ms
 ✓ tests/tenant-isolation.test.ts > scopeFilter helper (unit) > overwrites a caller-supplied collegeId for tenant users 0ms
 ✓ tests/tenant-isolation.test.ts > scopeFilter helper (unit) > refuses callers with no tenant and leaves platform admins unrestricted 1ms
 ✓ tests/tenant-isolation.test.ts > scopeFilter helper (unit) > narrowTo is ignored for tenant users 0ms
 ✓ tests/tenant-isolation.test.ts > audit trail of isolation attempts > logs successful sensitive actions with the right tenant 2ms
 ✓ tests/colleges.test.ts > college application & approval workflow > public application creates a pending college and a pending admin who cannot sign in 44ms
 ✓ tests/colleges.test.ts > college application & approval workflow > application cannot smuggle status, adminUserId or role 8ms
 ✓ tests/colleges.test.ts > college application & approval workflow > rejects duplicate college names (case-insensitive), codes and admin e-mails — atomically 68ms
 ✓ tests/colleges.test.ts > college application & approval workflow > super admin approves: college and admin become active, admin is e-mailed and can sign in 59ms
 ✓ tests/colleges.test.ts > college application & approval workflow > rejection requires a reason and keeps the admin locked out 57ms
 ✓ tests/colleges.test.ts > college application & approval workflow > enforces valid status transitions only 69ms
 ✓ tests/colleges.test.ts > college application & approval workflow > two concurrent approvals: exactly one succeeds 27ms
 ✓ tests/colleges.test.ts > college application & approval workflow > suspend (reason required) blocks existing sessions and refresh; reactivate restores access 285ms
 ✓ tests/colleges.test.ts > college directory > public directory lists only active colleges and exposes no private fields 19ms
 ✓ tests/colleges.test.ts > college directory > public directory supports search and pagination 15ms
 ✓ tests/colleges.test.ts > college directory > platform list supports status filtering and is super-admin only 32ms
 ✓ tests/departments-users.test.ts > departments CRUD > creates, reads, updates and archives a department 86ms
 ✓ tests/departments-users.test.ts > departments CRUD > validates input, and supports search and pagination 100ms
 ✓ tests/departments-users.test.ts > departments CRUD > treats regex metacharacters in search as literal text 8ms
 ✓ tests/departments-users.test.ts > users management > lists with filters and search 59ms
 ✓ tests/departments-users.test.ts > users management > admin can update safe fields of a user but not e-mail or role via PATCH 44ms
 ✓ tests/departments-users.test.ts > users management > rejects duplicate e-mails and bad payloads when creating users 41ms
 ✓ tests/departments-users.test.ts > users management > suspend / reactivate follow valid transitions 32ms
 ✓ tests/audit.test.ts > audit logging > records login success and failure 48ms
 ✓ tests/audit.test.ts > audit logging > records the lock-out event 100ms
 ✓ tests/audit.test.ts > audit logging > records sensitive administrative actions with actor, entity and request id 30ms
 ✓ tests/audit.test.ts > audit logging > never persists passwords, tokens or secrets 6ms
 ✓ tests/audit.test.ts > audit logging > is append-only: updates and deletes are rejected 7ms
 ✓ tests/audit.test.ts > audit log API > supports filtering and pagination, newest first 51ms
 ✓ tests/audit.test.ts > audit log API > populates the actor without exposing secrets 35ms
 ✓ tests/models.test.ts > model registry > registers all 16 required models 3ms
 ✓ tests/models.test.ts > model registry > builds the critical unique indexes in MongoDB 19ms
 ✓ tests/models.test.ts > uniqueness guarantees > prevents duplicate registrations 18ms
 ✓ tests/models.test.ts > uniqueness guarantees > prevents duplicate attendance records 6ms
 ✓ tests/models.test.ts > uniqueness guarantees > prevents duplicate certificate numbers and verification codes 12ms
 ✓ tests/models.test.ts > uniqueness guarantees > allows only one VALID certificate per recipient/event/type, but permits a reissue after revocation 17ms
 ✓ tests/models.test.ts > uniqueness guarantees > prevents duplicate achievement awards and duplicate badges 12ms
 ✓ tests/models.test.ts > uniqueness guarantees > prevents duplicate team names (case-insensitive) per event, duplicate submissions and duplicate evaluations 25ms
 ✓ tests/models.test.ts > validation rules > requires a college for staff roles and forbids one for super admins; students may be external 7ms
 ✓ tests/models.test.ts > validation rules > rejects unknown roles and malformed e-mail addresses 3ms
 ✓ tests/models.test.ts > validation rules > validates event dates, team size and enumerations 10ms
 ✓ tests/models.test.ts > validation rules > never serialises secrets from users or QR session tokens 9ms
 ✓ tests/bootstrap.test.ts > first-admin bootstrap > lets exactly one of many concurrent requests win (atomic) 141ms
 ✓ tests/bootstrap.test.ts > first-admin bootstrap > refuses a missing or wrong bootstrap token 19ms
 ✓ tests/bootstrap.test.ts > first-admin bootstrap > refuses once the platform is initialised, even with the right token 8ms
 ✓ tests/bootstrap.test.ts > first-admin bootstrap > created a working Super Admin flagged as the bootstrap admin, never exposing the flag 28ms
 ✓ tests/bootstrap.test.ts > first-admin bootstrap > is entirely disabled (404) when BOOTSTRAP_TOKEN is not configured on the server 3ms
 ✓ tests/bootstrap.test.ts > first-admin bootstrap > validates the payload strictly 7ms
 ✓ tests/ratelimit.test.ts > rate limiting > throttles repeated login attempts with HTTP 429 and a standard error body 91ms
 ✓ tests/ratelimit.test.ts > rate limiting > throttles the sensitive endpoints (bootstrap / forgot-password) 19ms
 ✓ tests/ratelimit.test.ts > transport hardening > rejects browsers from origins that are not on the allow-list 5ms
 ✓ tests/ratelimit.test.ts > transport hardening > limits body size and returns JSON 404s for unknown routes 7ms
 Test Files  14 passed (14)
      Tests  261 passed (261)
   Start at  11:13:25
   Duration  50.28s (tests 77%, setup 11%, import 9%, transform 2%)
```


---

# Slice 4 — Smart QR attendance: test results

Executed in the Slice 4 build session. Server tests: Vitest 5.1 + Supertest against a **real MongoDB 8.3.7 single-node replica set** (transactions on). Client tests: Vitest 2.1 + jsdom 26 + Testing Library. Node 22.

| Check | Result |
|---|---|
| Baseline before any Slice 4 change (Slice 1–3 snapshot) | 16 files, **292 tests passed** |
| `tsc --noEmit` server / client / client including tests | clean / clean / clean |
| **Server full suite after Slice 4** (all slices) | **20 files, 354 tests passed** (292 existing + 62 new) |
| **Client suite** (new in Slice 4; the client had no tests before) | **6 files, 69 tests passed** |
| Client production build | succeeds; main bundle 744 kB (was 1 218 kB before lazy-loading); scanner chunk 473 kB and chart chunk 471 kB load on demand |
| Real-process smoke test (server booted with the seed; real HTTP + real WebSocket clients) | login, pass issue, token format, scan, live push to organizer, live notification to student, duplicate refusal, check-out, CSV + PDF export, cross-college 404s — all as expected |
| Mutation check of the security tests | removing the cross-event check or the "not yet checked out" guard made 3 tests fail (then restored) |

The one existing test I had to change is `models.test.ts` ("registers all 16 models" → 17, because `QrCredential` is a new collection). Nothing else in the Slice 1–3 suites was edited.

New server suites: `attendance.qr.test.ts` (24: pass generation, hash-only storage, cross-event, revoke/regenerate/expiry, cancelled registration, scan sequencing, tenant/role isolation, audit, **20-way concurrent scans/check-outs**), `attendance.ops.test.ts` (26: sessions, multi-session, windows, late calculation, manual actions, corrections + history + concurrency, dashboard totals/college/department, roster filters, history, lookup, exports for every report type in CSV and PDF with permission checks, student privacy, notifications, per-user rate limiting vs the global limiter), `attendance.realtime.test.ts` (5: real sockets — unauthenticated rejection, push on scan, tenant/role isolation of rooms, per-user notifications), `attendance.policy.test.ts` (7: windows, lateness boundary, states, CSV safety, token and pass-code primitives).
New client suites: scanner flows and every rejection state, live dashboard update without refresh, reconnect indicator, camera permission/insecure-context/start-stop/unmount handling, QR pass page (all states), student portal, notification bell, attendee list, reports, correction dialog.

**Not executed:** a real camera or phone, a real browser end-to-end run, and `npm audit`. The QR decoder is mocked in client tests; verify the scanner on a device with the manual checklist in [ATTENDANCE.md](ATTENDANCE.md).

Environment note: the sandbox could not download mongodb-memory-server's binary, so a real `mongod` 8.3.7 from conda-forge was used via `MONGOMS_SYSTEM_BINARY`. On a normal machine `npm test` downloads its own binary as before.


---

# Slice 5 — Chat, communication & notification centre

Executed with Vitest against a real MongoDB 7.0.34 single-node replica set (transactions enabled) and, for the browser client, jsdom + Testing Library.

| Suite | Before Slice 5 | After Slice 5 | New |
|---|---:|---:|---:|
| **Server** (`npm test`) — 25 files | 354 | **462 passed / 462** | +108 |
| **Client** (`npm run test -w client`) — 9 files | 69 | **144 passed / 144** | +75 |
| **Total** | 423 | **606** | +183 |

Every pre-existing test still passes unchanged except one *intentional* update: `models.test.ts` asserted "exactly 17 models" and now asserts the 24 models that exist after Slice 5 (names listed explicitly). No Slice 1, 2 or 4 test was weakened.

**New server suites**
| File | Tests | Covers |
|---|---:|---|
| `chat.conversations.test.ts` | 29 | direct-chat rules, same/cross-college, tenant isolation, event-chat eligibility (registered / waitlisted / cancelled / locked), auto-creation on publish, channels (audiences, invite-only, moderators, silence, close, leave/rejoin), directory, list/search/archive/mute |
| `chat.messages.test.ts` | 24 | atomic ordering, idempotency, **25 concurrent senders**, **10 concurrent identical retries**, validation, XSS sanitising, replies, edit/delete ownership + edit window, reactions (limits, races), unread/delivered/read receipts + privacy, cursor pagination, search, reports + audit |
| `chat.attachments.test.ts` | 13 | magic-byte validation (10 disguised/unsupported files), size limits, hostile file names, inline vs attachment download headers, access control, pending-file rules, deletion removes bytes, orphan purge |
| `chat.realtime.test.ts` | 21 | socket auth (missing / malformed / expired / revoked / expiry-disconnect), live delivery to all tabs and nobody else, unauthorised `chat:join` (same-college and cross-college), eviction on removal / registration cancel / event cancel, typing (incl. flood limit), delivery & read receipts, presence + privacy + multi-tab, `chat:sync` |
| `notifications.slice5.test.ts` | 21 | preferences (defaults, partial merge, validation, privacy), chat notifications, coalescing under a 12-message burst, per-message mode, muted/disabled categories, announcements + permanent de-duplication, categories/filters/unread summary, read-all by category, isolation, mandatory system notices, backfill, e-mail opt-in and daily digest |

**New client suites**
| File | Tests | Covers |
|---|---:|---|
| `chat.test.tsx` | 43 | inbox rendering/filters/loading/empty/error, navigation + deep links, history & pagination, optimistic send / retry with the same key, announcements, live push (dedupe, typing, receipts, edits, reactions, reconnect banner, removal), reactions, reply, edit, delete confirm, report, XSS-safe rendering, attachments (upload, validation, chips, preview, download, errors), emoji picker, details/moderation panel, search |
| `notifications.test.tsx` | 19 | centre (filters, mark-all, open, states), bell + live alerts (sound, toast, suppression while viewing, browser notification with previews off), preferences (every control, optimistic save + rollback, permission flows, muted list, error/retry) |
| `chat-ui.test.tsx` | 13 | date/last-seen formatting, linkify safety, highlight, receipt ticks, file checks, emoji validator parity with the API, typing-store expiry |

## Static checks and builds
```
npm run typecheck          server: 0 errors   client: 0 errors
npm run typecheck:tests -w client   0 errors
npm run build              server (tsup) OK   client (vite) OK, chat UI code-split into its own chunk
```

## End-to-end smoke test of the **built** server (`node dist/server.js`)
Real `mongod` replica set, `SEED_ON_START=true`, real HTTP + WebSocket client — 12/12 checks passed: directory; websocket `chat:ready`; college admin creates an announcement channel; announcement is sanitised (`<b>` stripped), persisted and pushed live; idempotent retry (`200`, `duplicate: true`); other college gets `404` reading the channel and `NOT_FOUND` joining its room; PNG upload accepted through the raw-body route (CORS `X-File-Name` header works); disguised HTML rejected `415`; attachment downloads byte-for-byte with `nosniff`; other college gets `404` on the file; notification list + preference persistence.

## Bugs found by the tests while building (all fixed)
* "Read-only archive after event cancellation" could never work: cancelling an event also cancels every registration, so access was judged on registration status. Access after cancellation now depends on prior chat membership.
* Chat notifications were never flagged e-mailable, so a user who opted in to chat e-mails would have received none.
* Presence "went offline" timer could raise an unhandled database error during shutdown; now fully self-contained.
* Emoji picker options were labelled by one keyword only ("party" matched two emoji) — now labelled with their full description.
* Widening the client `notificationsApi.list` return type broke Slice 4 test mocks at type level; the new fields are optional.

---

# Slice 6 — AI career platform: test results

Executed 2026-11-28 on **Node v22.23.5 / npm 10.9.9**, Vitest 5, against a real **MongoDB 8.3.7** (conda-forge build, because the sandbox could not reach MongoDB's download host; `mongodb-memory-server` was pointed at it with `MONGOMS_SYSTEM_BINARY`). Not run on Node 20 or on the default MongoDB version that `mongodb-memory-server` downloads on a normal machine.

| Check | Result |
|---|---|
| Baseline before any change (Slice 5 as uploaded) | server 462/462, client 144/144, typecheck clean |
| **Server** `npm test -w server` (2 consecutive full runs) | **34 files, 659/659 passed** (462 existing + 197 new), ≈190 s |
| **Client** `npm test -w client` | **12 files, 240/240 passed** (144 existing + 96 new) |
| Typecheck (`tsc --noEmit`) server and client | clean |
| Production build (`npm run build`) | server (tsup) and client (vite) succeed |
| Production-build smoke test | built server + real replica-set MongoDB + a local OpenAI-compatible HTTP provider: login, upload PDF, background analysis → completed, SSE chat stream, usage counters, PII masked in the provider request, fabricated skill dropped, graceful SIGTERM — all as expected |

New server test files (all use the real MongoDB and real PDF/DOCX bytes; the AI provider is mocked **in tests only**):

| File | Tests | Covers |
|---|---|---|
| `ai.provider.test.ts` | 23 | Anthropic + OpenAI/compatible adapters vs a local HTTP server: request shape, SSE framing (split chunks, CRLF), usage, retries/`Retry-After`, 401/404/429/5xx mapping, timeout, idle-stream timeout, abort, empty/non-JSON bodies, "not configured" status, test-hook guard |
| `ai.engine.test.ts` | 47 | Redaction, injection detection, ReDoS guard, skill matching, structure parsing, grounding, scoring, schema leniency/strictness, PDF/DOCX parsing and rejection (encrypted, macro, zip-bomb, mismatched, scanned), next-action rules |
| `ai.resumes.test.ts` | 31 | Upload validation, list/preview/download headers, background analysis lifecycle, grounding end-to-end, masking toward the provider, injection warning, repair/failure/provider-error paths, one-running-analysis, stale-job recovery, ATS endpoint, history, secure deletion on disk |
| `ai.jobs.test.ts` | 9 | Paste/upload JD, grounded matching + percentage formula, alias/word-boundary matching, fencing, failures, cascades |
| `ai.career.test.ts` | 22 | Skills/gap/goals, roadmap generation/progress/history/archiving, interviews (generation, atomic answer claiming, release on failure, summary best-effort, analytics) |
| `ai.chat.test.ts` | 19 | Context scoping (events/registrations/profile), masking, injection, SSE streaming, **real client disconnect keeps partial answer**, regenerate safety, pagination, management |
| `ai.usage.test.ts` | 14 | Logging without content, counters, daily request/token limits, **atomic quota under concurrency**, per-user limits, college aggregate privacy |
| `ai.isolation.test.ts` | 26 | 401/403 by role, same-college / other-college / external isolation across 27 endpoints, NoSQL-injection, mass-assignment, delete-my-data |
| `ai.dashboard.test.ts` | 6 | Readiness formula, renormalisation, next actions, trend |
| `models.test.ts` (updated) | 12 | Now expects 36 models and the new unique/partial-unique indexes |

New client test files: `ai-assistant.test.tsx` (20), `ai-resumes.test.tsx` (28), `ai-career.test.tsx` (48) covering chat, streaming, history, upload (drag-drop, validation), analysis results (polling, disclaimer, tabs), job matching, skills, interviews, roadmap, usage, hub, plus loading / error / not-configured states.

### Verification notes
* **Mutation checks.** Deliberately breaking the owner filter made 4 isolation tests fail (restored afterwards), so those tests are not vacuous.
* **Bugs found by the tests and fixed during development:** quadratic e-mail regex (ReDoS), alias collision that mapped "HTML" to "HTML/CSS", canonical names replacing the student's own wording, idle-stream timeout reported as "unavailable", `dropped` counter read before it was computed, default résumé not sent when comparing a job, duplicate user bubble while streaming, unlabeled file input, answer textarea named after the question, "PDF or DOCX or TXT" grammar.
* **One unexplained flake.** During the very first full-suite run, the HTTP-level "concurrent requests never exceed the daily limit" test failed once; it passed in the following runs and in 600 stress-test requests under CPU load. I could not reproduce it. While investigating I hardened the reservation code against a *possible* cause (a duplicate-key error on the first request of the day was treated as "limit reached"), but I could not make that cause fail a test, so I do **not** claim it was the root cause. Two later full runs were clean.
* **Not verified:** behaviour against a live Anthropic/OpenAI endpoint (needs your key; see `docs/AI.md` §9), Node 20, real browsers (UI tests run in jsdom; use `docs/MANUAL_TESTING.md` §N), mobile layouts beyond class-based responsiveness.
* `npm audit` still lists findings in dev-only tooling (vitest/vite/esbuild/tinypool, pre-existing); none are in the runtime dependencies added by Slice 6.

---

# Slice 7 — Certificates & Gamification: test results

All numbers below come from runs of the **final ZIP extracted into an empty directory** (`npm ci` → typecheck → tests → build). Environment: Node 22.23 / npm 10.9, MongoDB 7.0.34 single-node replica set (transactions on), Linux sandbox.

| Check | Result |
|---|---|
| `npm ci` (fresh unzip) | 724 packages installed, exit 0 (only the pre-existing `EBADENGINE` warning for `@zxing/library`, which asks for Node ≥24, is printed) |
| `npm run typecheck` (server + client) | clean, 0 errors |
| Server tests | **39 files, 755 tests passed** (baseline before this slice: 34 files, 659 tests) → +5 files, +96 tests |
| Client tests | **14 files, 296 tests passed** (baseline: 12 files, 240 tests) → +2 files, +56 tests |
| `npm run build` | exit 0 (server bundle + client production build) |
| Failures / skipped / flaky | none observed in 2 full server runs (development tree and fresh unzip) and 2 full client runs. The server suite takes ≈3.5 min on the sandbox. |

### New / changed test files
| File | Tests | Covers |
|---|---|---|
| `server/tests/certificates.test.ts` | 32 | eligibility (present/late/absent/excused, unregistered, event not finished, completion %, late exclusion, registration-only), templates (defaults, validation, RBAC, tenant, audit, sample PDF, one-per-event under concurrency), issuing (number/code/snapshot/PDF status/notification/audit, **12 parallel issues → 1 certificate**, bulk, disabled template, auto-issue on completion with system actor), access (own-only, 404 not 403, other tenant, anonymous, staff, failed-PDF regeneration, stable bytes), search/filters/pagination/regex-escaping/tenant, organiser scoping, super-admin read-only, report, revoke (reason/actor/time/history/audit/notification, parallel revoke → 1), reissue (admin only, new number+code, linked, parallel → 1) |
| `server/tests/certificates.verify.test.ts` | 9 | public verification: valid (exact payload), no private data/ids, revoked (no holder/reason), reissue, not-found identical for unknown/malformed, **not discoverable** by number/id/name/listing, cross-tenant identical answer + no management access, unique unguessable codes + sequential numbers, per-IP rate limit |
| `server/tests/gamification.test.ts` | 30 | rules (defaults, RBAC, validation, tenant, audit, inactive), awarding (record, replay, **25 parallel → 1**, 15 parallel different → exact total, **cap held under 8 parallel**, only active students, no client award endpoint), integration (real manual check-in API, absent/excused pay nothing, refresh once + 6 parallel, completion threshold, Slice 6 career data capped + unfinished ignored, reissue doesn't pay twice, organiser event sync), badges (criteria, when/why, one notification, concurrency, defaults, profile/progress, history, CRUD/validation/tenant/audit, inactive, cap of 50), admin history/report, access control |
| `server/tests/leaderboard.test.ts` | 18 | ranking (competition ranks 1,2,2,4), deterministic tie order, summing, pagination + own row, empty, suspended; monthly (UTC boundaries), event (participants/staff only, cross-college participants, anonymity); privacy (anonymous masking, staff view, no e-mail/roll/phone/ids, settings validation); tenant isolation (forged `collegeId`, super admin, no-college student, moved student, roles) |
| `server/tests/slice7.misc.test.ts` | 7 | unique/partial indexes exist and reject duplicates, atomic counter under concurrency, audit `actionPrefix` filter (tenant-scoped, rejects injection), notification categories, muted category respected, badge notification exactly once |
| `server/tests/models.test.ts` (updated) | – | registry now expects 40 models (4 new) |
| `client/tests/certificates.test.tsx` | 32 | My certificates (loading/empty/error+retry/filter/preview+QR/download/failure/revoked), public verification (valid/revoked/not-found/malformed/error+retry/paste link), staff management (list, summary, search, empty/error, revoke reason rules + failure, reissue only for college admin, super-admin read-only), event workspace (roster, issue all/selected/refusal, filters, empty/error, live preview + exact payload, attendance toggles, tabs, sample PDF, points sync) |
| `client/tests/gamification.test.tsx` | 24 | achievements (loading, totals, one-time refresh, badges/progress bars, empty/error, rules explanation, history, privacy), leaderboard (ranks/ties/anonymous/you, pinned own row, loading/empty/error, monthly, event list limited to confirmed registrations, platform-admin college choice), admin (rule edit + validation, badge toggle/create/criteria, award history filters, reports + audit link) |

### Verification beyond unit tests
* **Real-process end-to-end run.** The compiled server (`node dist/server.js`) was started against a real MongoDB 7 replica set, seeded with the demo data, and the manual-testing flow was driven over HTTP: event completion hook → eligibility (1 of 5 eligible; completion 0 eligible at 50%) → bulk issue → repeat issue (0 new) → student list/detail/PDF (`%PDF-`, 4,982 bytes) → public verify (valid; tampered code 404; certificate-number lookup 404; Kaveri admin 404) → points 25 (attendance 10 + certificate 15), refresh awarded 0, badges *First Steps* + *Certified*, leaderboard, `POST /gamification/me/award` 404 → revoke (download 409, verify "revoked" with only `status, certificateNumber, collegeName, revokedAt, message`) → reissue v2 → audit actions → 5 notifications → 35 verify calls from one IP → 429. Nothing in the browser UI was exercised this way (see below).
* **PDF inspected.** A certificate was rendered and rasterised and looked right (frame, name auto-fit, signature, number); the QR code was decoded from the rasterised PDF and equals `APP_URL/verify/<code>`.
* **Mutation checks** (changes reverted afterwards, sources compared byte-identical): treating revoked as valid → 2 verify tests failed; removing the college filter from the leaderboard → 11 failed; randomising the award idempotency key → 8 failed.
* **Bugs found by testing and fixed during development:** a muted-notification test that passed vacuously (wrong HTTP verb hidden by a guard) was rewritten to assert for real; passing API functions straight to TanStack `mutationFn` leaked an extra argument (wrapped); the Slice 1 model-count test legitimately changed from 36 to 40.

### Not verified / known limitations
* **No real browser run.** UI tests run in jsdom; layouts at 375 px, keyboard use and the PDF opening in a browser were not exercised by me. Use `docs/MANUAL_TESTING.md` §O.
* **Not tested on Node 20 or on MongoDB Atlas.** Local runs used Node 22 and MongoDB 7.0 replica set; the leaderboard uses `$setWindowFields`/`$rank` (MongoDB ≥ 5.0).
* **MongoDB binary in the sandbox.** `mongodb-memory-server` could not download its binary here, so the tests ran against a MongoDB 7.0.34 `mongod` installed from conda-forge (`MONGOMS_SYSTEM_BINARY`). On your machine the project's normal download is unchanged.
* **E-mail delivery** of certificate/badge notifications was not tested (no SMTP configured); in-app notifications were.
* Product limitations (points are not clawed back on revoke, Latin-only PDF fonts, Slice 3 certificate types absent, etc.) are listed in `docs/CERTIFICATES_GAMIFICATION.md` §5.
* `npm audit` findings in dev-only tooling are unchanged from earlier slices; the one new runtime dependency (`qrcode`, already used by the client) was not separately audited.


# Slice 8 results (analytics, tenant administration, limits, reports)

Baseline before Slice 8 (Slice 7 ZIP, working tree): server 755 tests in 39 files, all passing.

## Fresh-unzip results (project extracted from `campusx-slice8.zip` into an empty directory, `npm ci`)
| Check | Result |
|---|---|
| `npm ci` | exit 0 |
| `npm run typecheck` (server + client) | exit 0, no errors |
| `npm run build` (server + client) | succeeded (client "built in ~17.5 s"; existing >500 kB chunk warning is unchanged) |
| Server tests | **812 passed in 46 files**, run in four chunks (197 + 138 + 198 + 279) |
| Client tests | **325 passed in 16 files**, single run, exit 0 |

## Working-tree results (before packaging)
| Check | Result |
|---|---|
| Server tests | 812 passed in 46 files, four chunks (a single run was killed by the sandbox, so chunks were used; every file ran once) |
| Client tests | 325 passed in 16 files |
| Typecheck / production build | clean / succeeded |

New in Slice 8: 7 server test files (57 tests) — `analytics.metrics`, `analytics.access`, `tenant.limits`, `platform.admin`, `reports.export`, `audit.ops`, `ops.down` — and 2 client test files (`analytics.test.tsx`, `platform.test.tsx`). A client baseline was not measured, so the number of new client tests is not stated.

Server chunks: (1) `ai.*`; (2) `analytics.*`, `attendance.*`, `audit*`, `auth`, `bootstrap`; (3) `catalog`, `certificates*`, `chat.*`, `colleges`, `concurrency`, `departments-users`, `events`; (4) all remaining files.

## Caveats
* **MongoDB 8.3.7.** The sandbox could not download the usual test MongoDB, so the server tests ran against a `mongod` 8.3.7 binary from conda-forge (via `MONGOMS_SYSTEM_BINARY`), as a replica set. They have not been run against the MongoDB version you normally use.
* **No browser testing.** The UI was tested only with jsdom component tests (Vitest + Testing Library) with mocked API calls. No real browser or end-to-end run was performed; charts are stubbed in the tests.
* No flaky tests were observed. The only failures during development were real defects, fixed before these runs: an export permission hole, an audit response-shape regression, and the hard-coded model count (now 42).
