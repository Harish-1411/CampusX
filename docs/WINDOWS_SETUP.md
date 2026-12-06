# Windows + VS Code setup

## 1. Install the tools
1. **Node.js 22 LTS** — https://nodejs.org (accept the defaults). Verify in a new terminal: `node -v` (v20 or newer) and `npm -v`.
2. **Visual Studio Code** — https://code.visualstudio.com
3. Optional: **Git** — https://git-scm.com

## 2. Open the project
1. Unzip `campusx-slice2.zip` (e.g. to `C:\dev\campusx`).
2. In VS Code: **File → Open Folder…** → choose the `campusx` folder.
3. Open a terminal: **Terminal → New Terminal** (PowerShell is fine).

> If PowerShell says *"running scripts is disabled on this system"*, run once:
> `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`
> (or switch the terminal profile to **Command Prompt**).

## 3. Install and run
```powershell
npm install
copy .env.example .env
npm run dev
```
* The first start downloads MongoDB (a few minutes; Windows may show a firewall prompt — click **Allow access**, it only listens on localhost). Later starts are fast.
* When you see `CampusX API listening on http://localhost:5000` the demo-account table is printed above it.
* Open **http://localhost:5173**.

## 4. Demo accounts (development seed only)
Password for all: `CampusX@Demo2026`

| Role | Email |
|---|---|
| Super Admin | superadmin@campusx.example |
| College Admin (Vaigai) | admin.vaigai@campusx.example |
| College Admin (Kaveri) | admin.kaveri@campusx.example |
| Organizer | organizer.vaigai@campusx.example |
| Judge | judge.vaigai@campusx.example |
| Student | student1.vaigai@campusx.example |
| Student (no college) | student.external@campusx.example |
| College Admin (pending) | admin.pandian@campusx.example — cannot sign in until the Super Admin approves "Pandian University…" |

The seed also creates sample events (a 3-seat workshop to try the waitlist, a pending approval, a private event…). Follow [MANUAL_TESTING.md](MANUAL_TESTING.md) for a guided tour.

Things to try: sign in as the Super Admin and approve the pending college; sign in as the Vaigai admin and confirm you can see no Kaveri data.

## 5. Run the tests
```powershell
npm test
```
Runs all suites (≈ 25 s). The first run downloads the same MongoDB binary if not cached.

## 6. Useful commands
```powershell
npm run typecheck     # type-check server + client
npm run build         # production builds
npm run dev:server    # API only
npm run dev:client    # web app only
```

## 7. Use MongoDB Atlas instead
Edit `.env`, set `MONGODB_URI=mongodb+srv://...`, restart `npm run dev`. Then create your admin with `npm run bootstrap:admin`.
(Set `SEED_ON_START=false` so demo accounts are not created in your real database.)

## Troubleshooting
| Symptom | Fix |
|---|---|
| `EADDRINUSE :5000` | Another program uses the port. Set `PORT=5001` in `.env` and `target` in `client/vite.config.ts` to match. |
| MongoDB "failed to start within …" | Antivirus scanning the first start. Retry; the timeout is 2 minutes. |
| Atlas: `ECONNREFUSED` / timeout | Add your IP under Atlas → Network Access. |
| Login works but you are signed out on refresh | You are using a different origin than `CLIENT_ORIGINS`; use http://localhost:5173. |

## 8. Testing the QR scanner (Slice 4)
* Same PC: use **http://localhost:5173** — the camera works on `localhost`.
* From a phone: browsers block the camera on plain `http://<ip>:5173`. Run `npm run dev:server` in one terminal and `npm run dev:https -w client` in another, open `https://<your-PC-IPv4>:5173` (see `ipconfig`) and accept the certificate warning. Allow Node.js on *Private networks* if Windows Firewall asks.
* The seed adds the live event **"Vaigai Tech Day (live now)"** — see [ATTENDANCE.md](ATTENDANCE.md) for the full guide and checklist.
* Production needs `QR_SECRET` (≥ 32 chars) in the server environment.

## 9. Trying Slice 5 (chat & notifications)
No new software is needed. After `npm install` and `npm run dev`:

1. Open **two different browsers** (or one normal + one private window) at http://localhost:5173 — each window keeps its own login.
   * Window A: `student1.vaigai@campusx.example`  ·  Window B: `organizer.vaigai@campusx.example` (password shown in the server console).
2. In A choose **Messages → New → People**, pick the organizer, and send a message. B receives it instantly (toast + chime + unread badge). Open it in B to see the read receipt turn blue in A, and type in B to see the typing indicator in A.
3. **Event chat:** register A for an event, then **Messages → New → Event chats → Join chat** (or use *Event chat* on the event page). Organizer B opens the same chat from *Event chats* and posts an announcement (tick *Send as announcement*).
4. **Channels:** sign in as `admin.vaigai@campusx.example` → *New → Channels → Create channel*.
5. **Attachments:** drag an image or PDF into the composer (images ≤ 5 MB, documents ≤ 10 MB). Files are stored in `server/uploads/chat` (created automatically, git-ignored).
6. **Preferences:** bell → ⚙, or http://localhost:5173/app/notifications/preferences. *Browser notifications* ask the browser for permission; they work on `http://localhost`.
7. Tests: `npm test` (server, ~2.5 min) and `npm run test -w client` (~25 s). Both start their own in-memory MongoDB; the first run downloads it.

New environment variables are all optional (`CHAT_UPLOAD_DIR`, `CHAT_EDIT_WINDOW_MINUTES`, `PRESENCE_GRACE_SECONDS`, `MAINTENANCE_ENABLED`) — see `.env.example`.
Windows notes: the upload folder is created relative to where you start the server (`server/`); if you run from another folder set `CHAT_UPLOAD_DIR` to an absolute path such as `C:\campusx-uploads`. Allow *Node.js* through Windows Firewall if you test from a phone on the same network.

## 6. Optional: turn on the AI features (Slice 6)
The AI pages (assistant, resume analyzer, interviews, roadmap...) need an AI provider key. Without one they still open, but every AI action says **"AI is not configured"**.
1. Open `.env` in VS Code (the file you created with `copy .env.example .env`) and fill in the *AI career platform* block, for example:
   ```ini
   AI_PROVIDER=anthropic
   AI_API_KEY=your-secret-key
   AI_MODEL_HEAVY=claude-sonnet-5-5   # optional
   ```
   Never commit `.env` or paste the key into chat or screenshots.
2. Stop the server (**Ctrl+C**) and run `npm run dev` again.
3. Sign in as `student1.vaigai@campusx.example`, open **AI & Career → AI assistant** and ask a question.
Uploaded resumes are stored under `server\uploads\resumes` (ignored by git). Full details: [AI.md](AI.md).


## 10. Trying Slice 7 (certificates & gamification)
No extra software or settings are needed — the PDF generator and QR code are plain npm packages installed by `npm install`, and verification links are built from `APP_URL` in your `.env` (default `http://localhost:5173`; change it if you serve the app elsewhere so printed QR codes point to the right address).

```powershell
npm install        # picks up the new `qrcode` dependency in the server workspace
npm run dev
```
Then follow section **O** of [MANUAL_TESTING.md](MANUAL_TESTING.md). To run only the new tests:
```powershell
npm run test -w server -- certificates gamification leaderboard slice7
npm run test -w client -- certificates gamification
```
If a downloaded certificate PDF opens blank in the browser preview, save it and open it in Adobe Reader/Edge — the file is a standard PDF generated server-side.


## 11. Trying Slice 8 (analytics, tenants, limits)
No new software. `npm install` (or `npm ci`) then `npm run dev`. Optional `.env` values: `ANALYTICS_CACHE_SECONDS=30` (use `0` while experimenting so numbers refresh instantly) and `EXPORT_MAX_ROWS=10000`.

Limits use database transactions, so MongoDB must run as a **replica set** (Atlas does; for a local install start `mongod --replSet rs0` once and run `rs.initiate()`). Without one, creating a user/event/certificate **only for a college that has a limit set** fails with a transaction error; colleges without limits are unaffected.

Follow section **P** of [MANUAL_TESTING.md](MANUAL_TESTING.md). Tests only for this slice:
```powershell
npm run test -w server -- analytics tenant platform reports audit.ops ops.down
npm run test -w client -- analytics platform
```
CSV files open in Excel with correct accents (UTF-8 BOM). Cells starting with `'` are intentional (formula protection).
