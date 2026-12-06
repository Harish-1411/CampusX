# Slice 5 — Messaging, communication & notification centre

Real-time chat (direct, event group, college channels), an extended notification centre with per-user preferences, and the Socket.IO events behind them. Everything builds on the existing Slice 1–4 foundations (JWT, RBAC, tenant scoping, audit log, `Notification` model, `notify()`, Socket.IO handshake).

* [How it works](#how-it-works) · [Who can talk to whom](#who-can-talk-to-whom-access-rules) · [REST API](#rest-api-chat) · [Notification API](#notification-api-extended) · [Socket.IO events](#socketio-events) · [Data model](#data-model) · [Security](#security) · [Configuration](#configuration) · [Known limitations](#known-limitations--future-work)

All responses use the standard envelope `{ success, data, meta? }` / `{ success: false, error: { code, message } }`. Base path `/api/v1`. Chat routes need a Bearer token and are rate-limited **per user**.

## How it works

```
 client ──REST──▶ chat.routes ─▶ services ─▶ MongoDB            (source of truth, always written first)
    ▲                               │
    └──── Socket.IO ◀── bus.emit* ◀─┘                            (push only; a missed push loses nothing)
```

* **Persistence first, push second.** A message is stored, then broadcast to the `conv:<id>` room. Offline users read it from the database on return, and receive a notification row.
* **One authority for access** — `server/src/modules/chat/chat.access.ts`. Every REST route and every socket join goes through `loadConversation()`; eligibility is re-evaluated on every call (no cached permissions).
* **Ordering & unread without O(n) writes.** Each conversation has an atomic counter (`messageSeq`, `$inc`). Messages carry that `seq`; a participant stores `lastReadSeq`/`lastDeliveredSeq`. Unread = `messageSeq − lastReadSeq`.
* **Idempotent sends.** The client generates `clientMessageId`; a unique index makes retries return the original message instead of creating a duplicate (also under concurrent retries).
* **Realtime is optional.** If the socket is down, the UI shows a "Reconnecting" banner and polls (8 s open chat / 15 s inbox / 30 s unread badge). On reconnect the client re-syncs rooms (`chat:sync`) and refetches.

## Who can talk to whom (access rules)

| Conversation | Created | Who has access |
|---|---|---|
| **Direct** | by either person (`POST /chat/conversations/direct`) | The two participants only. Allowed when both are in the **same college**; or share an **event** (two co-registered students, or a registered student and a manager of that event — organizer assigned to it, or the college admin); platform admins ↔ college admins. Anything else → `404`. If a cross-college relationship ends (registration cancelled), the history stays readable but posting stops. |
| **Event group** | automatically when an event reaches `published`, or on first join | **Managers** (assigned organizers, college admin of the owning college) always. **Students** with a *confirmed* registration (waitlisted only if the policy allows) after joining explicitly. Everyone else — including other colleges' staff and unregistered students — gets `404`. |
| **College channel** | by a **college admin** only | Members of that college only. `audience` decides who is enrolled automatically: `college`, `department`, `organizers`, or `invite` (explicit members). |

### Event-chat policy (per event, editable by managers)
| Setting | Default | Effect |
|---|---|---|
| `allowWaitlisted` | `false` | Waitlisted registrants may join. |
| `postCancel` | `revoke` | When the event is **cancelled**: `revoke` removes participants' access immediately (live sockets are ejected); `read_only` keeps a read-only archive for people who had joined. Managers keep read access either way. |
| `lockAfterDays` | `7` | Participants become read-only this many days after the event ends (`null` = never). Managers can still post. |
| `postingPolicy` | `everyone` | `admins_only` = announcement mode: members can read and react, not post. |

Cancelling a registration (by the student, an organizer, or via team changes) removes access **immediately**: REST returns `404`, and the user is removed from the socket room.

### Permission levels
`write` (post + react) · `react` (read + react; announcement-only) · `read` (silenced, closed, locked, archived) · none (404).
Moderators: event managers, the college admin of a channel's college, channel `owner`/`moderator`. They may delete others' messages, remove/silence members and change settings. **Nobody can edit another person's message**, moderators included. Admins and channel owners cannot be removed or silenced.

## REST API (`/chat`)

### Conversations
| Method & path | Access | Notes |
|---|---|---|
| GET `/chat/conversations` | any signed-in user | Query: `type` (`direct\|event\|channel`), `archived`, `muted`, `q`, `page`, `limit`. Returns conversations newest-activity first with `unread`, `lastMessage`, `level`, `mutedUntil`. `summary: { unread, unreadConversations }` excludes muted conversations. Also enrols the user in matching audience channels. |
| GET `/chat/conversations/unread` | any | `{ unread, unreadConversations }` (sidebar badge). |
| GET `/chat/conversations/:id` | participant | Detail incl. `event` info, `eventPolicy`, `memberCount`, `isModerator`. |
| POST `/chat/conversations/direct` | any | `{ userId }` → get-or-create (idempotent from both sides). |
| POST `/chat/conversations/channels` | college admin | `{ name, channelKind, description?, audience?, departmentId?, postingPolicy?, memberIds? }`. Kinds: `announcement` (default audience `college`, admins-only), `general`, `department`, `organizers`, `custom` (invite). `409 CHANNEL_EXISTS` for a duplicate name. Audited. |
| PATCH `/chat/conversations/:id` | moderator | `{ name?, description?, postingPolicy?, status? ('active'\|'closed'), eventPolicy? }`. Audited. |
| PATCH `/chat/conversations/:id/me` | participant | Personal state only: `{ mute?: 'off'\|'1h'\|'8h'\|'1w'\|'forever', archived?: boolean }`. |
| POST `/chat/conversations/:id/leave` | member | Channels and event chats (not DMs, not event organizers). |
| POST `/chat/conversations/:id/join` | college member | Rejoin a public channel you left (not if a moderator removed you). |
| GET `/chat/channels/discover` | any | Public channels in your college you are not in. |
| GET `/chat/events/available` | student / organizer / admin | Events you may chat in, with `joined` and `conversationId`. |
| POST `/chat/events/:eventId/conversation` | qualifying student or manager | Creates (if needed) and joins the event chat. `403` unregistered, `409 CHAT_NOT_AVAILABLE` before publication. |

### Members & moderation
| Method & path | Access | Notes |
|---|---|---|
| GET `/chat/conversations/:id/participants` | participant | `page`, `limit`, `q`. Includes `online`, `lastSeenAt` (privacy-filtered), `external` (other college). |
| POST `/chat/conversations/:id/participants` | moderator | `{ userIds[] }` (max 100). Channels: same-college only. Event chats: only people who qualify. Notifies the added people. |
| DELETE `/chat/conversations/:id/participants/:userId` | moderator | Sets `removed`, ejects live sockets, audited. |
| PATCH `/chat/conversations/:id/participants/:userId` | channel owner / college admin | `{ role: 'moderator'\|'member' }`. |
| POST `…/participants/:userId/silence` · `…/unsilence` | moderator | `{ minutes }` (1 – 43 200). Silenced members can read but not post or react. |
| POST `/chat/messages/:id/report` | participant | `{ reason: 'spam'\|'harassment'\|'inappropriate'\|'other', details? }`. Stores a snapshot of the text. Idempotent per reporter. |
| GET `/chat/conversations/:id/reports` | moderator | `status` filter. |
| POST `/chat/reports/:id/resolve` | moderator | `{ status: 'resolved'\|'dismissed', note? }`. |

### Messages
| Method & path | Notes |
|---|---|
| GET `/chat/conversations/:id/messages` | Cursor pagination: `limit` (≤100, default 30), `before=<seq>` (older) or `after=<seq>` (gap fill). `meta: { hasMore, nextBefore, lastSeq }`. Returns reactions, attachments, reply quotes and — on **your** messages — `receipt: { status: sent\|delivered\|read, delivered, read, total }` (counts only for conversations ≤ 200 members). Fetching marks the page as *delivered*. |
| POST `/chat/conversations/:id/messages` | `{ body?, clientMessageId?, replyToId?, attachmentIds?[≤5], kind?: 'text'\|'announcement' }`. `201` new, `200` duplicate (`meta.duplicate: true`). `kind: announcement` needs a moderator. Body ≤ 4000 chars, sanitised. `403` read-only, `409 CONVERSATION_CLOSED`. |
| PATCH `/chat/messages/:id` | `{ body }`. Author only; within `CHAT_EDIT_WINDOW_MINUTES` (`409 EDIT_WINDOW_CLOSED`). |
| DELETE `/chat/messages/:id` | Author, or a moderator (audited `chat.message.delete_moderated`). Soft delete: text cleared, files removed from disk, reactions dropped. Idempotent. |
| POST `/chat/messages/:id/reactions` | `{ emoji }` — validated emoji, max 6 per person and 20 distinct per message. Double clicks are harmless. |
| DELETE `/chat/messages/:id/reactions/:emoji` | URL-encode the emoji. |
| POST `/chat/conversations/:id/read` | `{ seq? }` — marks read up to `seq` (default: latest); never moves backwards; clears the conversation's chat notifications; broadcasts the read receipt unless the reader disabled receipts. |
| GET `/chat/search/messages` | `q` (≥ 2 chars, literal substring, case-insensitive), optional `conversationId`, `page`, `limit`. Only conversations you can access *now*; deleted messages never match. |

### Attachments
| Method & path | Notes |
|---|---|
| POST `/chat/conversations/:id/attachments` | **Raw binary body** with header `X-File-Name: <url-encoded name>` (the declared `Content-Type` is ignored). Returns the attachment (`status: pending`) to reference in `attachmentIds`. Pending files expire after 24 h. Rate limit 20/min/user. |
| GET `/chat/attachments/:id` | Authenticated download. Access = access to the conversation (others → `404`). Always `Content-Disposition: attachment`, except raster images with `?inline=1`. Sent with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. |

Allowed types (verified by **content**, extension must agree): images PNG/JPEG/WebP/GIF ≤ **5 MB**; PDF, DOCX, PPTX, XLSX, TXT, CSV ≤ **10 MB**. SVG, HTML, scripts, executables and archives are rejected (`415 UNSUPPORTED_FILE_TYPE`); oversize → `413 FILE_TOO_LARGE`.

### People & presence
| Method & path | Notes |
|---|---|
| GET `/chat/directory` | `q`, `limit`. Same-college people. With `eventId`: managers see that event's registrants; registrants see its organizers (and co-participants only when searching by name, ≥ 3 chars). |
| GET `/chat/presence?userIds=a,b` | `{ [userId]: { online, lastSeenAt } }` for up to 50 people **who share a conversation with you** and who allow it; others are omitted/hidden. |

## Notification API (extended)

The Slice 4 notification system was **extended, not duplicated**. Same model, same `notify()`, same `notification:new` event.

| Method & path | Notes |
|---|---|
| GET `/notifications` | Adds `category` filter (`chat\|event\|attendance\|team\|announcement\|system`). `summary: { unread, unread_<category>… }`. Each item has `category`, `count` (events folded into it), `meta.conversationId`. |
| POST `/notifications/read-all` | Optional `?category=`. |
| POST `/notifications/:id/read` | unchanged. |
| GET `/notifications/preferences` | Complete object with defaults filled in. |
| PATCH `/notifications/preferences` | Partial, deep-merged, strictly validated. Shape below. |

```jsonc
{ "categories": { "chat":{"enabled":true,"email":false}, "event":{…}, "attendance":{…}, "team":{…}, "announcement":{…} },
  "browser": { "enabled": false, "previews": true },
  "soundEnabled": true,
  "emailFrequency": "instant",          // or "daily_digest"
  "chatDelivery": "summary",            // or "every_message"
  "privacy": { "showOnlineStatus": true, "showLastSeen": true, "readReceipts": true } }
```
`system` notices (event cancelled, registration removed…) cannot be switched off.

**Delivery rules inside `notify()`**
1. A category switched off creates nothing (no row, no push, no e-mail).
2. `dedupeKey` (permanent): the same announcement/message is never delivered twice to a user (unique partial index).
3. `groupKey` (coalescing): while unread, further messages of one conversation fold into the same row (`count++`, latest text). Reading the conversation or the row releases the key. Users can choose `every_message` instead.
4. E-mail: legacy callers that pass `email` keep working (default `event/attendance/team/announcement` = on, `chat` = off). `daily_digest` queues rows (`emailStatus: pending`) and an hourly job sends **one** summary (≥ 20 h after the oldest item).
5. Muted conversations (`mutedUntil`) generate no notifications. In channels > 200 members only announcements notify.
6. Rows written before Slice 5 are categorised automatically at start-up.

**Browser notifications** use the standard `Notification` API (tab or installed PWA in the background). Background Web Push (VAPID/service worker) is future work.

## Socket.IO events

Handshake unchanged (`auth: { token }` = access JWT; verified, token-version checked, disconnected at expiry — the client reconnects with a refreshed token). On connect the server joins the socket to `user:<id>` and to the `conv:<id>` room of every conversation the user **currently** has access to, then emits `chat:ready`.

### Client → server
| Event | Payload | Ack / behaviour |
|---|---|---|
| `chat:join` | `conversationId` | `{ ok: true }` or `{ ok:false, error:'NOT_FOUND'\|'RATE_LIMITED' }`. Runs the full access check (tenant + eligibility). |
| `chat:leave` | `conversationId` | — |
| `chat:sync` | — | After a reconnect: re-validates every room, **leaves rooms whose access ended while offline**, returns `{ ok, conversationIds }`. |
| `typing:start` / `typing:stop` | `{ conversationId }` | Ignored unless the socket is in that room. Max 12 per 10 s per conversation. |
| `message:delivered` | `{ conversationId, seq }` | Updates `lastDeliveredSeq` (clamped to existing messages). |

### Server → client
| Event | Room | Payload |
|---|---|---|
| `message:new` | `conv` | Full message DTO (no per-viewer fields). |
| `message:updated` | `conv` | Message DTO (edit). |
| `message:deleted` | `conv` | `{ id, conversationId, seq, deletedBy }` |
| `reaction:update` | `conv` | `{ conversationId, messageId, userId, emoji, action, reactions:[{emoji,count}] }` |
| `typing` | `conv` (others) | `{ conversationId, userId, name, isTyping }` |
| `receipt:update` | `conv` | `{ conversationId, userId, kind:'delivered'\|'read', seq }` (read receipts only if the reader allows) |
| `presence:update` | `conv` rooms (≤ 200 sockets) | `{ userId, online, lastSeenAt }`. Sent only if the user allows it; 8 s grace period avoids flicker on reload. |
| `conversation:update` | `conv` / `user` | `{ conversationId, reason: 'added'\|'settings'\|'preferences' }` |
| `conversation:removed` | `user` | `{ conversationId, reason: 'removed'\|'left'\|'access_ended' }` — the user was also removed from the room. |
| `conversation:read` | `user` | `{ conversationId, seq }` — keeps the reader's other tabs in sync. |
| `member:update` | `conv` | `{ conversationId, action:'added'\|'removed'\|'role'\|'silenced'\|'unsilenced', userIds }` |
| `notification:new` | `user` | `{ id, type, category, title, message, link, count, meta, createdAt }` |
| `chat:ready` | socket | `{ userId }` |

Rooms are created **only by the server**; clients can ask, never decide.

## Data model

New collections (all indexed; see the model files):

| Model | Purpose / key indexes |
|---|---|
| `Conversation` | `type` direct\|event\|channel, `collegeId`, `messageSeq`, `lastMessage`, event policy. Unique: `directKey` (direct), `eventId` (event), `(collegeId, nameKey)` (channel). |
| `ConversationParticipant` | membership + per-user state (`lastReadSeq`, `lastDeliveredSeq`, `lastReceiptSeq`, `mutedUntil`, `archived`, `silencedUntil`, `role`, `status`). Unique `(conversationId, userId)`. |
| `Message` | `seq`, `body`, `kind`, `replyTo`, `attachmentIds`, soft-delete fields. Unique `(conversationId, seq)`; unique partial `(conversationId, senderId, clientMessageId)`. |
| `MessageAttachment` | metadata only; bytes live in storage under a random key never sent to clients. |
| `ChatReaction` | unique `(messageId, userId, emoji)`. |
| `ChatReport` | moderation queue with evidence snapshot; unique `(messageId, reporterId)`. |
| `NotificationPreference` | one document per user; a missing document means defaults. |

**Changed models:** `Notification` gains `category`, `count`, `dedupeKey`, `groupKey`, `meta`, `emailStatus` (+ indexes); `User` gains `lastSeenAt` (hidden from JSON). No existing field was removed or renamed.

## Security

* **Tenant isolation:** channels are bound to `collegeId`; a user of another college (or a platform admin) gets `404` on every route and cannot join the socket room. Event chats admit only that event's managers and qualifying registrants. Direct chats admit only their two participants — even college admins cannot read a DM.
* **No existence leaks:** unauthorised access is always `404`, never `403`.
* **Ownership:** edit = author only; delete = author or moderator (audited). Attachments can only be attached by their uploader, in the conversation they were uploaded to, once.
* **Input:** strict Zod schemas (unknown fields rejected); message text is stripped of tags, scripts, control and bidi-override characters and stored/rendered as plain text; the client renders it with React nodes (never `innerHTML`) and links only `http(s)` URLs with `rel="noopener noreferrer nofollow"`.
* **Uploads:** content sniffing (magic bytes) + extension agreement + per-type size caps; random storage keys with owner-only file mode; safe `Content-Disposition`, `nosniff`, sandboxing CSP; orphaned uploads purged after 24 h.
* **Rate limiting:** REST per user — chat 400/min, message-writing actions 60/min, uploads 20/min. Sockets per socket — typing 12/10 s, join 30/10 s, sync 6/10 s, delivered 120/10 s.
* **Audit log (`/audit`):** `chat.channel.create`, `chat.conversation.update`, `chat.member.add|remove|role|silence|unsilence`, `chat.message.delete_moderated`, `chat.message.report`, `chat.report.resolve`, `chat.announcement.post`.
* **Privacy:** presence/last-seen are visible only to people who share a conversation with you and honour your settings; read receipts can be disabled.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `CHAT_UPLOAD_DIR` | `uploads/chat` | Where attachment bytes are stored (relative to the server's working directory). **Back this up / mount a persistent volume in production.** |
| `CHAT_EDIT_WINDOW_MINUTES` | `1440` | How long authors may edit a message (`0` = unlimited). |
| `PRESENCE_GRACE_SECONDS` | `8` | Delay before a user whose last tab closed is shown offline. |
| `MAINTENANCE_ENABLED` | `true` | Hourly jobs: purge orphaned uploads, send e-mail digests, backfill notification categories. |

## Slice 3 compatibility

Nothing in Slice 3 (Hackathon Arena: submissions, judging, leaderboard, results) was touched or assumed. The notification categories and types already reserve `submission_update`, `submission_deadline`, `judge_assignment` and `result_published` (category **event**), and `notify()` accepts them, so when Slice 3 emits them they will appear in the centre, honour preferences and de-duplicate without further chat work. Future integration points: call `notify({ type: 'submission_update', … })` from the submission service; add a per-team conversation type (`type: 'team'`) if team chat is wanted — `eventLevel`-style access rules would key off team membership.

## Known limitations / future work

* **Single node.** Presence and socket rooms live in process memory. For several API instances add the Socket.IO Redis adapter (`@socket.io/redis-adapter`) and move the presence map to Redis.
* **Local file storage.** `chat.storage.ts` is the only module touching the disk; swap it for S3/GCS (same `put/stream/exists/remove` API) for multi-node or ephemeral hosts. No antivirus scanning (content sniffing only).
* **Browser push** works while a tab/window is open. True background Web Push needs a service worker + VAPID keys.
* **Search** is a case-insensitive substring scan limited to accessible conversations — fine for campus scale; for very large archives use Atlas Search or a text index.
* **Receipts** are tracked per member only up to 200 members; larger channels show "sent".
* **Notifications in big channels:** above 200 members only announcements notify (by design); the unread badge still counts everything.
* **History** is visible to every current member, including messages from before they joined.
* No message threads, pinned messages, voice/video, @mentions, end-to-end encryption, or message forwarding.
* The e-mail digest is a plain-text summary sent at most once per ~20 h per user.
