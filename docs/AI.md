# CampusX Slice 6 — AI career platform

Students get an AI assistant, a resume analyzer with an ATS-style estimate, job-description matching, a skills-gap dashboard, mock interviews, a personalised career roadmap and a usage dashboard.
Everything is saved in MongoDB, private to the student, and scoped to their college.

> **Nothing in production is simulated.** If no AI provider is configured, every AI endpoint answers `503 AI_NOT_CONFIGURED` naming the missing environment variables, and the UI shows a banner saying so. The only mock AI in the repository lives in `server/tests/ai.helpers.ts` and cannot be activated outside `NODE_ENV=test`.

---

## 1. Configure an AI provider

Set these in the **server** environment (`.env` at the project root, or `server/.env`). API keys exist only on the server; the browser never sees them.

| Variable | Default | Meaning |
|---|---|---|
| `AI_PROVIDER` | *(unset)* | `anthropic`, `openai` or `openai_compatible`. If only `AI_API_KEY` is set, `anthropic` is assumed. |
| `AI_API_KEY` | *(unset)* | The provider's secret key. **Required.** Min. 8 characters. |
| `AI_MODEL` | `claude-haiku-5-5` for Anthropic; **required** for the others | Model used for chat, question generation and summaries. |
| `AI_MODEL_HEAVY` | = `AI_MODEL` | Optional stronger model for resume analysis, job matching, answer evaluation and roadmaps. |
| `AI_BASE_URL` | Anthropic `https://api.anthropic.com`, OpenAI `https://api.openai.com/v1`; **required** for `openai_compatible` | Endpoint override. |
| `AI_TIMEOUT_MS` | `60000` | Hard timeout per provider call. |
| `AI_STREAM_IDLE_TIMEOUT_MS` | `30000` | A stream that sends nothing for this long is aborted. |
| `AI_MAX_RETRIES` / `AI_RETRY_BASE_MS` | `2` / `600` | Retries (exponential back-off, honours `Retry-After`) for 429, 5xx and network errors. Timeouts are never retried. |
| `AI_MAX_OUTPUT_TOKENS` / `AI_HEAVY_MAX_OUTPUT_TOKENS` | `2048` / `6000` | Output caps for normal / heavy tasks. |
| `AI_DAILY_REQUEST_LIMIT` | `150` | Provider calls per student per UTC day. |
| `AI_DAILY_TOKEN_LIMIT` | `400000` | Tokens per student per UTC day. |
| `RESUME_UPLOAD_DIR` | `uploads/resumes` | Where resume files are stored (use a persistent, encrypted, backed-up volume in production). |
| `RESUME_MAX_PER_USER` | `10` | Stored resumes per student. |

### Examples
```ini
# Anthropic (Claude)
AI_PROVIDER=anthropic
AI_API_KEY=sk-ant-...
AI_MODEL=claude-haiku-5-5
AI_MODEL_HEAVY=claude-sonnet-5-5      # optional, better analysis quality

# OpenAI
AI_PROVIDER=openai
AI_API_KEY=sk-...
AI_MODEL=<a chat model you have access to>

# Any OpenAI-compatible server (Groq, OpenRouter, Ollama, vLLM, LM Studio, Gemini's OpenAI endpoint ...)
AI_PROVIDER=openai_compatible
AI_BASE_URL=http://localhost:11434/v1
AI_API_KEY=ollama
AI_MODEL=llama3.1
```
Restart the server after changing them. `GET /api/v1/ai/status` (any signed-in user) reports `configured`, the provider/model names and the **names** of any missing variables, never a secret.

> **Verification status.** The adapters were tested against local HTTP servers that speak the providers' documented wire formats (request shape, headers, SSE framing, usage fields, error codes). They have **not** been exercised against a live provider in this repository's test run, because that needs your API key. After configuring, follow §9 ("Verify with your real key") once.

### How the adapters behave
* **Anthropic** — `POST {base}/v1/messages` with `x-api-key` and `anthropic-version: 2023-06-01`; streaming reads `content_block_delta` text and takes usage from `message_start` (input) and `message_delta` (output).
* **OpenAI / compatible** — `POST {base}/chat/completions` with a bearer token. Official OpenAI gets `max_completion_tokens`, JSON mode and `stream_options.include_usage`; compatible servers get `max_tokens` and only widely supported parameters.
* Both use plain `fetch` (no vendor SDK), so there are no extra Node-version requirements.
* If a provider returns no token counts, usage is estimated (≈4 characters/token) and flagged `estimatedTokens` in the log.
* Failures map to safe, student-readable codes: `AI_NOT_CONFIGURED` (503), `AI_TIMEOUT` (504), `AI_PROVIDER_RATE_LIMITED` (429), `AI_PROVIDER_AUTH` (502; the message never includes the key), `AI_PROVIDER_REJECTED` (502, e.g. wrong model name), `AI_PROVIDER_UNAVAILABLE` (502), `AI_BAD_RESPONSE` (502), `AI_LIMIT_REACHED` (429, the student's own daily limit).

---

## 2. What each module really does

| Module | Computed locally from the actual resume/profile | Done by the AI (then validated) |
|---|---|---|
| **Resume analysis** | Text extraction (PDF/DOCX), section detection, contact details, word/bullet/metric counts, action-verb ratio, completeness score, all 9 ATS category scores and the overall score | Structured extraction (education, experience, projects, certifications, skills), language suggestions, strengths/weaknesses, quality ratings (0–100) for experience, projects and role relevance |
| **ATS estimate** | Weighted composition: structure 12, keywords 18, skills 14, education 8, experience 12, projects 12, certifications 4, formatting 10, role relevance 10 (= 100). Role keywords are matched against the resume text with word-boundary and alias handling | The three quality ratings above feed the experience, projects and relevance categories |
| **Job matching** | Which required/preferred skills literally appear in the resume; the match % = 65 % required coverage + 15 % preferred coverage + 20 % AI relevance rating (weights renormalised if a part is absent) | Parsing the job description into requirements, relevance of experience, improvement plan |
| **Skills gap** | Entirely rule-based: role vocabulary vs verified resume skills + self-reported skills, importance-weighted coverage (a skill being learned counts half) | — |
| **Roadmap** | Skill-gap input, progress, history | The week-by-week plan |
| **Interviews** | Score aggregation, topic/type/difficulty analytics | Questions, per-answer feedback, written summary |
| **Dashboard** | Everything (readiness = weighted mean of the available signals: ATS 30, completeness 20, skills coverage 25, interview average 25; next actions are plain rules) | — |

### "Never fabricate" safeguards
* **Grounding.** Every entity the AI reports (name, institution, employer, project, certification, skill, quoted snippet) must literally appear in the resume text, otherwise it is discarded. Contact details are read locally and never taken from the AI.
* **Job requirements are grounded** in the job-description text. Keyword recommendations may only name skills that the job wants **and** the resume lacks, and are labelled "add only if you genuinely have it".
* **Schema validation.** Every AI response is parsed and validated with Zod (lenient about noise, strict about structure). Invalid output gets one automatic repair request, then fails with a clear error. Nothing unvalidated is stored.
* **The ATS score is always presented as an estimate**: the disclaimer text `ATS_DISCLAIMER` (in `shared/src/ai.ts`) accompanies every ATS number in the API and the UI.

---

## 3. Security and privacy model

| Concern | What is implemented |
|---|---|
| **Authorization** | Every `/ai` route requires a valid JWT. Student features require the `ai:use` permission (students only). College admins get only aggregate usage (`ai:usage_college`). |
| **Tenant / owner isolation** | Every query filters on the caller's `userId` **and** `collegeId`. Another student's, or another college's, ids return the same `404` as a non-existent id, and no AI call is made. Tests exercise 27 mutating/reading endpoints as a same-college peer, another college's student and an external student, and check that nothing changed and no AI call was made. |
| **Private conversations** | Conversations and messages are visible only to their owner. Not even admins can read them. |
| **File validation** | Type is decided by **content** (magic bytes + the extension must agree); max 5 MB; PDFs max 10 pages; password-protected PDFs, macro/ActiveX DOCX, malformed packages, path-traversal entries and **decompression bombs** (central-directory scan, nothing inflated) are rejected before any parser touches them. Scanned/image-only PDFs are rejected with an explanation (OCR is not supported). |
| **Safe storage** | Files get random 192-bit names, owner-only permissions, are never served by URL (authorised download route with `attachment`, `nosniff`, `no-store`, sandbox CSP). |
| **Secure deletion** | Deleting a resume (or "Delete all my AI data") removes DB rows and **overwrites the file with zeros before unlinking** (verified by test through a second hard link). Caveat: journaling file systems and SSD wear levelling can retain copies, so run production on an encrypted volume. |
| **Data minimisation** | Before text reaches the provider: e-mail addresses, phone numbers, links, Aadhaar-/PAN-/SSN-style IDs, payment cards (Luhn-checked), DOB lines and API-key/password-like strings are replaced by placeholders such as `[EMAIL]`. Chat messages have secrets, card and ID numbers masked before they are stored or sent. |
| **Prompt-injection protection** | Resume text, job descriptions, interview answers and organiser-written event data are wrapped in per-request, nonce-delimited blocks and declared inert data in the system prompt; invisible/bidi characters are stripped; instruction-like text is detected and shown to the student as a warning; the model never receives scoring authority (scores are computed server-side); output is Zod-validated and rendered as escaped text/safe Markdown. This reduces risk; no prompt-level defence is perfect, which is why the design keeps authority (scores, ownership, limits) out of the model's hands. |
| **Safe rendering** | AI Markdown is rendered without raw HTML, images are not loaded, only `http(s)`/`mailto` links are allowed (`rel="noopener noreferrer nofollow"`). |
| **Rate limiting & quotas** | Per-user per-minute limits on all `/ai` traffic, on AI-generating actions and on uploads; **atomic per-user daily request/token quotas** (unique-index counter, safe under concurrency); limit errors state when the quota resets (00:00 UTC). |
| **No training on your data** | CampusX never uses stored resumes or conversations to train anything. Requests to providers use their standard API endpoints, which at the time of writing state that API data is not used for training by default; **check your provider's current terms and account settings**, as CampusX cannot enforce a provider's policy. |
| **Usage logs hold no content** | `AIUsageLog` stores feature, model, token counts, latency, status and error code only. It is kept 400 days (TTL). "Delete all my AI data" keeps counters/logs (no content) so quotas cannot be bypassed. |

---

## 4. Data model (MongoDB)

New collections (all carry `userId` + `collegeId`; indexes in each `*.model.ts`):

| Model | Purpose | Notable indexes |
|---|---|---|
| `AIConversation`, `AIMessage` | Chat history | `{userId, lastMessageAt}`; unique `{conversationId, seq}` |
| `Resume` | Metadata + extracted text (text excluded from queries by default); bytes live on disk | `{userId, createdAt}` |
| `ResumeAnalysis` | One analysis run (status, stage, scores, extraction, ATS report) | partial **unique** `{resumeId}` where `active` (one running analysis per resume) |
| `JobDescription`, `JobMatch` | Saved job descriptions; match results | partial unique `{jobId, resumeId}` where `active` |
| `SkillProfile` | Target role, self-reported skills, learning goals | unique `{userId}` |
| `CareerRoadmap` | Weeks, goals, progress, history | partial unique `{userId}` where `status:'active'` |
| `InterviewSession`, `InterviewQuestion` | Mock interviews | unique `{sessionId, order}` |
| `AIUsageLog` | One row per provider call (no content) | `{userId, createdAt}`, TTL 400 d |
| `AIUsageCounter` | Atomic per-user daily counters | unique `{userId, day}`, TTL |

Background jobs (analysis, job matching) are persisted with `status` (`queued → processing → completed | failed`) and `stage`; the client polls. A job left "processing" for > 10 minutes (e.g. server restart) is failed on next read with `AI_JOB_INTERRUPTED`.

---

## 5. API reference

Base path `/api/v1/ai`. Responses use the project envelope `{ success, data, meta? }` / `{ success:false, error:{ code, message, details? } }`. Lists accept `page` and `limit` and return `meta { page, limit, total, totalPages }`. Unknown body fields are rejected (`400`). Student-only unless noted.

### Status, dashboard, privacy
| Method & path | Notes |
|---|---|
| GET `/status` | **Any signed-in role.** `{ configured, provider, model, missing[], message, limits }` |
| GET `/dashboard` | Scores, trend, skills identified / to improve, interview progress, active goals, readiness (with its inputs), recent conversations/analyses, next actions |
| DELETE `/me/data` | Deletes everything the student created in the AI platform, including stored files |

### Assistant
| Method & path | Notes |
|---|---|
| GET `/suggestions` | Personalised suggested questions |
| GET `/conversations` | `?page&limit&q` (title search; not a regex) |
| POST `/conversations` · GET/PATCH/DELETE `/conversations/:id` | Create empty / read / rename `{title}` / delete with messages |
| DELETE `/conversations` | Clear all chat history |
| GET `/conversations/:id/messages` | Cursor pagination: `?limit&before=<seq>` → `{ items, hasMore, conversation }` |
| POST `/chat` | `{ message (≤4000), conversationId?, stream? }`. JSON: `{ conversation, userMessage, assistantMessage, redacted }`. With `stream:true` → **SSE**: `meta` → `delta`* → `done` (or `error`). Errors before the first event are normal JSON errors (503/429/…); a browser disconnect aborts the provider call and keeps the partial answer with `status:"stopped"`. |
| POST `/conversations/:id/regenerate` | `{ stream? }`. The new answer is created before the old one is removed, so a failure never destroys the existing answer. |

### Resumes and analysis
| Method & path | Notes |
|---|---|
| POST `/resumes` | Raw file body with `X-File-Name` header (PDF/DOCX ≤ 5 MB) → `201` |
| GET `/resumes` · GET `/resumes/:id` | List with latest scores / detail |
| GET `/resumes/:id/preview` | Extracted text, detected sections and structure ("how a parser sees it") |
| GET `/resumes/:id/file` · DELETE `/resumes/:id` | Authorised download / secure delete (cascades) |
| POST `/resumes/:id/analyses` | `{ targetRole: frontend\|backend\|fullstack\|ai_ml\|data_analyst\|ui_ux\|cybersecurity\|software_tester\|general }` → **202**, background job. `409 ANALYSIS_IN_PROGRESS` if one is running. |
| GET `/analyses` · GET `/analyses/:id` · DELETE `/analyses/:id` | History (`?resumeId`) / poll or read results / delete |
| GET `/analyses/:id/ats` | Just the ATS report (`409 ANALYSIS_NOT_READY` until finished) |

### Job descriptions and matching
| Method & path | Notes |
|---|---|
| POST `/jobs` | `{ title, company?, text }` (80–15000 chars) |
| POST `/jobs/upload` | Raw PDF/DOCX/TXT ≤ 3 MB, `X-File-Name`, optional `?title&company` |
| GET `/jobs` · GET/DELETE `/jobs/:id` | |
| POST `/jobs/:id/matches` | `{ resumeId }` → **202** background job |
| GET `/matches` (`?jobId`) · GET/DELETE `/matches/:id` | Match %, matched/missing required & preferred, relevance, keyword advice, improvement plan, disclaimer |

### Skills
| Method & path | Notes |
|---|---|
| GET `/skills/roles` | The eight roles |
| GET `/skills/profile` · PUT `/skills/target-role` | `{ targetRole \| null }` |
| GET `/skills/gap` | `?role` (defaults to the target role) |
| POST `/skills` · DELETE `/skills/:key` | `{ name, status: have\|learning, category? }` |
| POST `/skills/goals` · PATCH/DELETE `/skills/goals/:goalId` | `{ title, skill? }` / `{ status, markSkillAcquired? }` |

### Roadmap
| Method & path | Notes |
|---|---|
| GET `/roadmap` | Active (or completed) roadmap with progress, or `null` |
| POST `/roadmap/generate` | `{ targetRole, goalStatement?, durationWeeks 2–16, hoursPerWeek 1–40 }` — archives the previous one |
| PATCH `/roadmap/goals/:goalId` | `{ done }` (idempotent) |
| GET `/roadmap/history` | Merged timeline of roadmap milestones, resume analyses and interviews + past roadmaps |
| DELETE `/roadmap/:id` | |

### Interviews
| Method & path | Notes |
|---|---|
| POST `/interviews` | `{ role, type: technical\|hr\|scenario\|coding\|mixed, difficulty: beginner\|intermediate\|advanced, questionCount 3–10 }` |
| GET `/interviews` (`?status`) · GET/DELETE `/interviews/:id` | Expected-answer points stay hidden until a question is answered or skipped |
| POST `/interviews/:id/questions/:qid/answer` | `{ answer }`. Atomic: a double submit is evaluated once (`409 ALREADY_ANSWERED`); an evaluation failure releases the question for resubmission |
| POST `/interviews/:id/questions/:qid/skip` | |
| POST `/interviews/:id/complete` | Final score + best-effort written summary (`summaryUnavailable` if the AI is down; scores are always saved) |
| GET `/interviews/analytics` | Topic-, type- and difficulty-wise averages, score trend |

### Usage
| Method & path | Notes |
|---|---|
| GET `/usage` · GET `/usage/calls` | Today vs limits, 30-day series, by feature, totals / paged call log |
| GET `/usage/college` | **College admin only.** Aggregates and active-student count; never names, prompts or resumes |

---

## 6. Rate limits and quotas

| Layer | Default |
|---|---|
| All `/ai` traffic, per user | 240 / minute |
| AI-generating actions, per user | 20 / minute |
| Uploads, per user | 12 / minute |
| Daily provider calls, per user | `AI_DAILY_REQUEST_LIMIT` (150) |
| Daily tokens, per user | `AI_DAILY_TOKEN_LIMIT` (400 000) |

Every provider call (including the one automatic JSON-repair retry) counts as one request. Failed calls count; blocked ones do not.

## 7. Known limitations

* **Not verified against a live provider** here (see §1). Quality of analysis depends on the model you choose; `AI_MODEL_HEAVY` is the main lever.
* **No OCR**: scanned/image PDFs are rejected. Multi-column PDFs may extract in an odd order, which the resume preview makes visible.
* The ATS estimate is a transparent heuristic, not any employer's ATS. Keyword vocabularies for the eight roles are curated in `server/src/modules/ai/taxonomy.ts` and should be tuned for your region and placements.
* **Background jobs run in-process.** A restart marks in-flight jobs failed (students retry). Horizontal scaling should move them to a queue (BullMQ/Agenda).
* Resume files are stored on local disk; use a persistent volume or swap `files/storage.ts` for S3/GCS.
* Daily limits reset at 00:00 UTC (05:30 IST).
* The assistant has no web access and no tools; it sees only the context CampusX provides (profile, resume-analysis summary, events visible to that student).
* English-language resumes and prompts only.
* On `SIGTERM`/`SIGINT` the server waits up to 15 s for running AI jobs to finish and save before exiting.

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Banner "AI features are not configured" | Set `AI_PROVIDER`/`AI_API_KEY` (and `AI_MODEL` for non-Anthropic) and restart |
| `AI_PROVIDER_AUTH` | The provider rejected the key; check it and the account's billing |
| `AI_PROVIDER_REJECTED … check AI_MODEL and AI_BASE_URL` | Wrong model name or endpoint |
| `AI_BAD_RESPONSE … unexpected format twice` | The model cannot follow the JSON format; use a stronger `AI_MODEL_HEAVY` |
| `AI_TIMEOUT` | Raise `AI_TIMEOUT_MS`, or use a faster model |
| "No selectable text was found in this PDF" | Image-only PDF; export a text PDF from Word / Google Docs |
| Analysis stuck at "Queued" after a deploy | It was interrupted; it fails automatically after 10 min, then start it again |

## 9. Verify with your real key (one-time, ~5 minutes)
1. Set the variables, restart, sign in as `student1.vaigai@campusx.example` (password `CampusX@Demo2026`).
2. **AI assistant** → ask "What should I learn to become a backend developer?" — text should stream in; **Usage** should show 1 request and non-zero tokens.
3. **Resume analyzer** → upload a text-based PDF/DOCX → Analyze (pick a role) → stages advance → results appear with the ATS disclaimer. If you see `AI_BAD_RESPONSE`, switch to a stronger `AI_MODEL_HEAVY`.
4. **Interview prep** → start a 3-question interview, answer one question → feedback appears → finish.
5. Check **Usage → Recent requests** for any `error` rows and their codes.
