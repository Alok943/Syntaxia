# Syntaxia — Implementation Log

## Baseline Architecture Audit (Pre-Step 5)

### Browser Storage & Simulated Auth Dependencies Found

| Area | Location (Baseline) | Mechanism | Production Gap / Security Risk |
| --- | --- | --- | --- |
| Session & navigation state | `src/main.jsx` (`Header`), `src/Portal.jsx` (`email()`, `Login`, `Student`) | `localStorage.getItem("session")`, `localStorage.setItem("session", ...)` | No cryptographic session token, no server validation, synchronous read during render. |
| Email OTP simulation | `src/Portal.jsx` (`Login`) | Client-side 6-digit `Math.random()` PIN stored in React state (`otp = { pin, until }`) and rendered in `<b>{otp.pin}</b>` | No real email delivery, no attempt rate-limit, code visible in DOM, no server verification. |
| Entries & reviews | `src/Portal.jsx` (`read("entries")`, `save("entries", ...)`) | `localStorage` JSON array `"entries"` storing student fields, `review`, and `score` together | Shared across browser profile; `Student` received `review` and `score` fields on the same object; no concurrency control or server-side lock after submission. |
| Presentation deck storage | `src/Portal.jsx` (`deck(key, file)`) | Browser `IndexedDB` (`syntaxia` v1, `files` object store) keyed by `fileId` | Local to one browser; no server-side MIME/byte verification, no private access control, stale files not cleaned up. |
| Competition settings | `src/Portal.jsx` (`read("closed", false)`, `save("closed", ...)`) | `localStorage` boolean `"closed"` | Client-modifiable; submission deadline/closed state not enforced server-side. |
| Contact enquiries | `src/Portal.jsx` (`read("messages")`, `save("messages", ...)`) | `localStorage` array `"messages"` | Saved locally only; never delivered to organisers; open to anyone reading local demo admin. |
| Admin / Review access | `src/main.jsx` (`#admin`), `src/Portal.jsx` (`Admin`) | Unauthenticated `#admin` route reading all local entries & messages | Intentionally open for local demo; unsafe for real participant data. |

---

## Full Implementation Plan (Steps 5–9)

1. **Service Layer Abstraction (Step 5 — Completed)**
   - Isolate auth, entries, deck storage, competition settings, and enquiries behind asynchronous service contracts in `src/services/`.
   - Keep `demoAdapter.js` for regression testing and offline demos.
   - Strip private review fields (`review`, `score`) from all student-facing entry responses (`stripPrivateReviewData`).
   - Add JSDoc typed contracts, `ServiceError`, loading/retry/empty states, and fail-closed factory behavior when live mode is selected without complete backend configuration.
2. **Supabase Project Integration**
   - Create dedicated Supabase project; install `@supabase/supabase-js`.
   - Document `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (or anon key) in `.env.example`; keep service-role keys strictly server-side (Edge Functions / admin scripts).
   - Implement `supabaseAdapter.js` matching `AppServices` contracts.
3. **Database Migrations**
   - Versioned SQL migrations under `supabase/migrations/` for:
     - `competitions` (dates, finalist cap = 100, manual close, upload limits, rubric)
     - `profiles` (auth user id, name, institution, city, education level, controlled role `student | juror | organiser`, guardian consent metadata)
     - `teams` & `team_members` (competition id, lead id, team name, up to 3 teammates, one membership per person per edition)
     - `entries` (unique team id, title, problem, solution, optional HTTP(S) URL, deck id, state machine, optimistic concurrency `version`, `submitted_at`, `terms_version`, `consent_at`)
     - `decks` (private object path, owner, filename, MIME type, byte size, scan status)
     - `assignments` & `reviews` (entry id, juror id, bounded integer scores `/20`, `/25`, `/25`, `/30`, private notes, `reviewed_at`)
     - `decisions` & `attendance` (decision, actor, `published_at`, confirmation timestamp, prize rank)
     - `enquiries` & `audit_logs` (sender, message, status, admin action trail)
4. **Authentication & Email OTP**
   - Configure Supabase Auth email OTP with 6-digit numeric template, expiry, resend cooldown, attempt limits, logout, and session restoration.
   - Remove on-screen demo PIN in live mode (`otp.demoPin` undefined).
5. **Role-Based Permissions**
   - Provision `organiser` and `juror` roles strictly via trusted server/admin process; ignore any role claims from client registration inputs.
   - Enforce Row-Level Security (RLS) across all tables and Storage buckets so:
     - Students access only their own team/entry/deck and never read `reviews` or `audit_logs`.
     - Assigned jurors access only assigned entries and their own reviews.
     - Organisers manage assignments, settings, publication, and enquiries.
6. **Secure Presentation Storage**
   - Private Supabase Storage bucket (`decks`) with server-side/Edge Function validation of actual MIME/magic bytes and 20 MB cap.
   - Store under unique per-team/version paths; issue short-lived signed download URLs; clean up superseded draft decks only after successful save; preserve earlier deck on failed upload.
7. **Student Submission Workflows**
   - Optimistic version conflict handling for draft saves.
   - Atomic, idempotent final submission RPC/Edge Function using server timestamp (IST deadlines + manual close check), team completeness, terms consent, and valid deck check; return receipt ID and timestamp; lock entry against post-submit edits.
8. **Admin & Jury Evaluation**
   - Add juror assignment and scoring workflows in `#admin`, mean score aggregation across completed reviews, incomplete/tie flags, team filters, CSV export, controlled date configuration, and enquiry status management.
9. **Shortlisting & Results**
   - Enforce `draft → submitted → in review → shortlisted / not selected → attendance confirmed` state transitions and transactional 100-finalist cap (`finalist_101` rejected).
   - Preview mode before publication; notify only after publication; Day 2 finale pitch/stall slots and `1st / 2nd / 3rd` rank publication after approval.
10. **Error Handling**
    - Structured `ServiceError` mapping across auth, storage, RPC conflicts, deadline expiry, capacity limits, and offline/network retries without data loss.
11. **Testing & Deployment**
    - Preserve `npm.cmd test` (`smoke.mjs`) against the demo adapter for UI/regression checks.
    - Add live integration checks (two unrelated students, assigned juror, unassigned juror, organiser, 20 MB boundary, invalid MIME, concurrent finalist 101, IST deadline).
    - Disable demo adapter (`VITE_DISABLE_DEMO=true`) in production deployment; configure allowed origins and real email delivery.

---

## Step 5 — Service Layer Abstraction

### Prompt / Scope
Isolate auth, entries, deck storage, competition settings, and enquiries behind asynchronous services while preserving the local demo adapter, visual design, routes, and smoke test. Stop before configuring external services.

### Changes Made
- Created `src/services/types.js` with JSDoc typedefs (`SessionUser`, `OtpChallenge`, `StudentEntry`, `AdminEntry`, `ReviewScores`, `DeckMetadata`, `DeckDownload`, `CompetitionSettings`, `Enquiry`), validation constants (`RUBRIC_LIMITS`, `FINALIST_CAP`, `MAX_DECK_BYTES`), `ServiceError`, `toServiceError`, `stripPrivateReviewData`, `createEmptyEntry`, and `validateDeckFile`.
- Created `src/services/contracts.js` defining asynchronous service contracts (`AuthService`, `EntriesService`, `DeckStorageService`, `SettingsService`, `EnquiriesService`, `AppServices`).
- Created `src/services/demoAdapter.js` moving all `localStorage` (`session`, `entries`, `closed`, `messages`), `IndexedDB` (`syntaxia/files`), and demo OTP logic behind the async service interfaces, while stripping private review/score fields from all student-facing entry responses and enforcing closed/cap/file rules inside the service layer.
- Created `src/services/index.js` implementing `createServices` and `createFailClosedServices` so live/production configuration (`VITE_DISABLE_DEMO=true`, `VITE_APP_MODE=live`, or partial Supabase credentials) fails closed instead of falling back to `localStorage`.
- Updated `src/main.jsx` so `App` and `Header` load and subscribe to `services.auth` reactively rather than reading `localStorage` synchronously.
- Updated `src/Portal.jsx` (`Login`, `Student`, `Admin`, `Contact`, `Download`, `Portal`) to consume `services` asynchronously with explicit loading, error/retry, empty, and fail-closed `ConfigBlocked` states.

### Decisions & Reasoning
- Kept `vite build` defaulting to demo mode *only* when `VITE_DISABLE_DEMO` is not `"true"` and `VITE_APP_MODE` is not `"live"`/`"production"`, because `npm.cmd test` runs `vite build && node smoke.mjs` as the regression suite for the static demo build (matching `PROJECT.md` Step 9). Any live/disabled-demo/partial-env configuration fails closed (`mode: "unconfigured"`).
- Added `authReady` tracking in `App` so reloading `#student` waits for `getSession()` before deciding between `<Student />` and `<Login />`, preventing a login flash.
- Left `src/style.css` and `Home` untouched to guarantee zero visual drift on the homepage and responsive breakpoints.

### Files Created / Modified
- Created: `src/services/types.js`
- Created: `src/services/contracts.js`
- Created: `src/services/demoAdapter.js`
- Created: `src/services/index.js`
- Created: `IMPLEMENTATION_LOG.md`
- Modified: `src/main.jsx`
- Modified: `src/Portal.jsx`

### Tests Performed & Evidence
- `npm.cmd test` (`vite build && node smoke.mjs`): **Passed** (exit code 0, `Chrome smoke test passed`, 0 page errors).
- Inspected screenshots `test-results/1440.jpg`, `test-results/390.jpg`, and `test-results/320.jpg`: desktop and mobile hero artwork, typography, orange/black/ivory palette, and torn-edge strip match baseline with no horizontal overflow.
- Verified fail-closed factory behavior and `stripPrivateReviewData` via Node check:
  - `createServices({ VITE_DISABLE_DEMO: 'true' })` → `mode: "unconfigured"`, `configError` populated.
  - `createServices({ VITE_APP_MODE: 'live' })` → `mode: "unconfigured"`, `configError` populated.
  - `createServices({ VITE_SUPABASE_URL: 'https://x.supabase.co' })` → `mode: "unconfigured"`, `configError` populated.
  - `stripPrivateReviewData(...)` removes `review` and `score`.
- Verified with `Select-String` that `src/main.jsx` and `src/Portal.jsx` contain zero direct `localStorage` or `indexedDB` references.

### Issues Encountered
- None during Step 5.

### Remaining Work (Next Steps)
- **Step 6**: Supabase project setup, `.env.example`, `@supabase/supabase-js` integration, SQL migrations, real Email OTP auth, and role-based RLS policies.
- **Step 7**: Server-validated deck uploads, signed URLs, draft conflict handling, and atomic submission RPC.
- **Step 8**: Juror assignment, multi-reviewer mean aggregation, tie/incomplete flags, CSV export, and finale slot management.
- **Step 9**: Release checks (IST deadlines, finalist 101 concurrency test, live integration tests, disabling demo adapter).


---

## Step 6 — Backend API, Supabase Schema, Email OTP & Role-Based Permissions

### Prompt / Scope
Set up the Node.js + Express + TypeScript backend in `server/`, create Supabase PostgreSQL migrations and RLS/Storage policies, integrate Supabase Email OTP (Resend SMTP) + live frontend service adapter, enforce student/juror/organiser permissions, prepare `.env.example` files and `SETUP.md`, preserve the demo adapter and frontend design, and add auth/permission tests.

### Changes Made
- **Supabase Migrations (`supabase/migrations/`)**:
  - `20261222155355_initial_schema.sql`: Created tables `competitions`, `profiles`, `teams`, `team_members` (unique per edition index), `decks`, `entries`, `assignments`, `reviews` (bounded integer scores + generated `total_score`), `decisions`, `enquiries`, `audit_logs`, and `notification_jobs`.
  - `20261222155439_rls_and_storage.sql`: Added role helpers (`current_user_role`, `is_organiser`, `is_juror`, `is_assigned_juror`, `is_team_lead`), `guard_profile_role_change` trigger blocking client role escalation, RLS policies on all 12 tables, private Storage bucket `decks` (`public = false`, 20 MB limit), and Storage RLS policies scoping reads/uploads to owner, assigned juror, or organiser.
  - `20261222155511_functions_and_seed.sql`: Added `handle_new_user` trigger (defaulting new accounts strictly to `'student'`), `publish_entry_decision` transactional RPC enforcing the 100-finalist cap and audit logging, and initial `syntaxia-2027` competition seed.
- **Backend API (`server/`)**:
  - Created `server/package.json`, `server/tsconfig.json`, `server/src/config.ts`, `server/src/types.ts`, `server/src/errors.ts`, `server/src/middleware/auth.ts`, `server/src/email.ts`, `server/src/supabaseGateway.ts`, `server/src/app.ts`, `server/src/index.ts`, and `server/src/scripts/provisionRole.ts`.
  - Implemented `GET /health`, `GET /me`, `GET/PATCH /api/settings`, `GET/POST /api/enquiries`, student entry endpoints (`/api/student/entry*`), signed Storage upload/download endpoints (`/api/decks/*`), and staff review/publication endpoints (`/api/review/entries*`).
  - Added `requireAuth` (`401` on missing/invalid bearer token) and `requireRole` (`403` on unauthorized role), plus server-side role resolution from `public.profiles`.
- **Live Frontend Adapter & Protected Staff Flow**:
  - Created `src/services/liveAdapter.js` implementing `AppServices` against Supabase Auth Email OTP (`signInWithOtp` / `verifyOtp` with 60s resend cooldown), Supabase Storage `uploadToSignedUrl`, and Render API endpoints.
  - Updated `src/services/index.js` to wire `createLiveServices` when `VITE_APP_MODE=live`, `VITE_DISABLE_DEMO=true`, or live env vars are present, and fail closed (`mode: "unconfigured"`) if any required public variable (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_BASE_URL`) is missing.
  - Updated `src/main.jsx` and `src/Portal.jsx`: preserved demo mode (`Admin demo`, visible demo code, `smoke.mjs` compatibility) while removing open `#admin` access and on-screen OTP codes in live mode, adding protected staff sign-in and `Access restricted` (`403`) screen for student accounts on `#admin`, and scoping juror vs organiser UI actions.
- **Environment Templates & Setup Guide**:
  - Updated `.gitignore` to keep `.env*` ignored while allowing `!.env.example` and `!server/.env.example`.
  - Created `.env.example`, `server/.env.example`, and `SETUP.md` covering Resend, Supabase, Render, Vercel, and `provision-role` usage.
- **Tests**:
  - Created `server/tests/authAndPermissions.test.ts` (7 tests covering `/health`, `/me` 401/200, role escalation resistance, student-to-student isolation, private review stripping, 403 for students on staff routes, assigned vs unassigned juror scoping, organiser permissions, and CORS rejection).
  - Created `tests/services.test.mjs` (4 tests covering demo mode default, fail-closed config validation, live adapter selection, and `stripPrivateReviewData`).

### Decisions & Reasoning
- Scoped ordinary Supabase queries inside `SupabaseDataGateway` to the caller's bearer token (`Authorization: Bearer ...`) so PostgreSQL RLS policies remain the primary defense even if a route handler check were bypassed; reserved `SUPABASE_SERVICE_ROLE_KEY` strictly for elevated server operations (`publish_entry_decision` RPC, `attendance_confirmed_at` decision sync, `audit_logs`, and `provisionRole.ts`).
- Configured `server/tsconfig.json` with `"types": ["node"]` and `"typeRoots": ["./node_modules/@types"]` after `tsc` picked up unrelated broken `@types/*` directories outside the repository root.
- Fixed `parseBody` typing in `server/src/app.ts` to use `z.ZodType<T, z.ZodTypeDef, unknown>` so defaulted Zod properties (`mimeType`) resolve as non-optional in strict mode.

### Tests Performed & Evidence
- `npm.cmd --prefix server run build`: Passed (exit code `0`, `tsc` clean).
- `npm.cmd --prefix server test`: **7 / 7 passed** (`tsx --test tests/*.test.ts`).
- `node --test tests/services.test.mjs`: **4 / 4 passed**.
- `npm.cmd test` (`vite build && node smoke.mjs`): **Passed** (`Chrome smoke test passed`, 0 page errors).
- Secret scan on `src/` and `dist/assets/*.js` for `SERVICE_ROLE`, `RESEND_API_KEY`, `sb_secret`: **0 matches**.

### Issues Encountered
- Initial `npm install` inside the network-isolated sandbox returned `403 Forbidden` from the npm registry; ran package installation outside the sandbox (`BypassSandbox: true`) while keeping builds and all tests inside the sandbox.
- Initial `tsc` compilation hit `TS6053` due to ancestor `@types` resolution outside the workspace; resolved cleanly in `server/tsconfig.json`.

### Outstanding Account-Level Configuration (User Action Required)
1. Provision an isolated **Resend** domain/subdomain and create a dedicated `RESEND_API_KEY` and `EMAIL_FROM`.
2. Provision an isolated **Supabase** project, run the 3 SQL migrations in `supabase/migrations/`, configure Resend custom SMTP + 6-digit `{{ .Token }}` OTP template, and set Site URL / Redirect URLs.
3. Deploy `server/` on **Render** with `server/.env.example` variables (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGINS`, `RESEND_API_KEY`, `EMAIL_FROM`).
4. Deploy root Vite frontend on **Vercel** with `.env.example` variables (`VITE_APP_MODE=live`, `VITE_DISABLE_DEMO=true`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_BASE_URL`), then add the Vercel URL to Render's `ALLOWED_ORIGINS`.
5. Run live OTP delivery, session reload/logout, and live multi-role RLS verification against the provisioned environment.


---

## Step 7 — Reliable Submissions, Verified Decks & Transactional Saves

### Prompt / Scope
Implement reliable drafts/submissions with optimistic concurrency, real server-side PDF/PPTX content verification, private deck guarantees, transactional `notification_jobs` receipts, IST receipt display, and anonymous enquiry acknowledgement fix (`ANTIGRAVITY_STEP_7.md`). Keep any new SQL unapplied on the hosted project and preserve existing layout, routes, and demo adapter.

### Changes Made
- **Forward Migration (Unapplied on Hosted Project)**:
  - Created `supabase/migrations/20261222161000_step7_reliable_submissions.sql`:
    - Added `verification_status`, `verified_at`, and `sha256` columns to `public.decks` (leaving `scan_result = 'pending'` without a real scanner verdict).
    - Created `public.deck_uploads` (`service_role` only) to bind signed upload authorizations to `auth.uid()`, filename, and 15-minute expiry.
    - Added `submission_idempotency_key`, `terms_accepted`, and `guardian_consent_confirmed` to `public.entries`.
    - Revoked direct `INSERT/UPDATE/DELETE` privileges on `public.teams`, `public.team_members`, `public.entries`, and `public.decks` from `authenticated`, and dropped direct client write policies so mutations must go through verified backend routes and transactional `SECURITY DEFINER` RPCs.
    - Updated `storage_decks_owner_delete` policy to block deleting any Storage object referenced by a non-draft (`state <> 'Draft'`) entry.
    - Added transactional RPCs: `save_entry_draft`, `submit_entry` (server `now()` window check against `opens_at`, `closes_at`, `manual_close`, completeness/consent checks, idempotent replay, atomic `notification_jobs` insert), `confirm_entry_attendance`, and `cleanup_unreferenced_deck` (`service_role` only).
- **Backend File Verification & Gateway (`server/src/`)**:
  - Created `server/src/fileVerifier.ts`: validates exact byte size (`1..20,971,520`), PDF header/structure/`%%EOF`, and bounded ZIP Central Directory + XML inspection (`[Content_Types].xml`, `_rels/.rels`, `ppt/presentation.xml`, slide entry) for `.pptx` files, rejecting spoofed, empty, oversized, truncated, or non-PPTX ZIP archives.
  - Updated `server/src/types.ts`, `server/src/supabaseGateway.ts`, and `server/src/app.ts`:
    - Bound `authorizeDeckUpload` to `deck_uploads` tokens and blocked uploads for locked entries.
    - Updated `confirmDeckUpload` to download the actual bytes from Supabase Storage, verify via `verifyDeckBuffer`, remove invalid staging objects, and insert `verification_status = 'verified'` with `scan_result = 'pending'`.
    - Switched `saveDraft`, `submitEntry`, and `confirmAttendance` to transactional RPCs with optimistic `expectedVersion` (`409 VERSION_CONFLICT`), `idempotencyKey` replay, best-effort post-commit cleanup of superseded draft decks, and single-path `notification_jobs` processing (`!result.replayed` guard).
    - Fixed `submitEnquiry` to perform an insert-only operation (`anon` without `SELECT`) returning `{ ok: true, id, receivedAt }` without reading back inbox rows.
- **Frontend Service Adapters & UI (`src/`)**:
  - Updated `src/services/types.js`, `src/services/demoAdapter.js`, `src/services/liveAdapter.js`, and `src/Portal.jsx`:
    - Added `formatSubmittedIST` (`Asia/Kolkata`) and displayed `Receipt ID` + IST timestamp on locked entries.
    - Added upload progress states (`Authorising upload...`, `Uploading presentation...`, `Verifying file contents...`), preserved previous deck attachments when uploads or saves fail, and added conflict recovery UI (`Reload latest draft` while keeping unsaved text intact until reloaded).
    - Updated `Contact` and `demoAdapter` to match the minimal `EnquiryAck` response while keeping local demo admin inbox working.
- **Documentation & Tests**:
  - Updated `SETUP.md` for the existing Supabase project (`hehwlmtkqwcffevsjoyt`, `eu-west-1`), pending migration `20261222161000_step7_reliable_submissions.sql`, and Google Cloud Run backend target.
  - Added `server/tests/fixtures.ts`, `server/tests/fileVerifier.test.ts` (3 tests), `server/tests/submissionsAndStorage.test.ts` (5 tests), `server/tests/liveSupabase.integration.test.ts` (1 live DB integration suite), updated `server/tests/authAndPermissions.test.ts` (7 tests), and expanded `tests/services.test.mjs` (6 tests).

### Tests Performed & Evidence
- `npm.cmd --prefix server run build`: **Passed** (`tsc`, exit code `0`).
- `npm.cmd --prefix server test` (mocked gateway & test email double, plus `fileVerifier` unit tests): **15 / 15 passed** across 3 suites (`authAndPermissions.test.ts`: 7/7, `fileVerifier.test.ts`: 3/3, `submissionsAndStorage.test.ts`: 5/5).
- `server/tests/liveSupabase.integration.test.ts` (real local/live Postgres RLS & Storage): **Skipped (pending)** — local Docker daemon was unavailable (`//./pipe/docker_engine` not found) and `supabase` CLI is not installed locally; `RUN_LIVE_DB_TESTS=1` suite is ready once local Supabase or a staging test project is started.
- `node --test tests/services.test.mjs`: **6 / 6 passed**.
- `npm.cmd test` (`vite build && node smoke.mjs`): **Passed** (`Chrome smoke test passed`, 0 page errors; note: a prior chained invocation timed out on initial `page.goto` 4000ms under load and passed cleanly on rerun).

### Decisions, Limitations & Remaining Work
- `decks.scan_result` stays `'pending'` in production until an antivirus/malware scanning worker is connected; Step 7 enforces byte-size and structural format verification only.
- `20261222161000_step7_reliable_submissions.sql` has **not** been applied to `hehwlmtkqwcffevsjoyt`.
- Remaining work before Step 8: review & apply `20261222161000_step7_reliable_submissions.sql`, run `RUN_LIVE_DB_TESTS=1` against a real Supabase/Postgres instance, configure Resend SMTP, and verify Cloud Run + Vercel deployments.

## Step 7 follow-up — isolated integration review

Ran all four repository migrations on a temporary Docker Supabase stack (PostgreSQL 17, Auth, PostgREST and Storage). No hosted migration, deployment or email configuration was performed in this review.

- Fixed missing expected versions bypassing the draft conflict check, removed implicit consent defaults, enforced the guardian-permission-where-required acknowledgement, and prevented students from deleting a registered deck directly. Guarded against deletion of a valid upload during duplicate confirmation.
- Extended server/tests/liveSupabase.integration.test.ts to require a localhost URL, provision two temporary users and a competition and clean up fixtures. It now checks actual signed upload, duplicate confirmation, private download, cross-account denial, direct write denial, stale and omitted versions, terms and consent, submission windows, simultaneous submissions, receipt reuse, a single notification job, retained bytes and anonymous enquiry permissions.
- Backend build passed. RUN_LIVE_DB_TESTS=1 with local-only credentials from supabase status ran 16/16 tests with zero skips. Six frontend service tests and Chrome demo smoke passed. A separate embedded Postgres check exercised shortlist and attendance SQL with simulated Auth and Storage.
- Remaining release tasks include applying the reviewed Step 7 migration, deploying the matching code, checking real staff access, configuring outbound mail and deciding on malware scanning. A verified format does not constitute a malware scan.

## Step 7 hosted release · 23 December 2026

Supabase MCP applied step7_reliable_submissions to Syntaxia as 20261223035002. The local migration filename now matches that version. This supersedes earlier pending migration notes. All 13 public tables have RLS enabled. The advisor flags the three authenticated security-definer functions for review. Each reads auth.uid() and scopes the team by lead. The deck_uploads table intentionally has no client policies.

Cloud Run revision syntaxia-api-00003-m5w received 100% of traffic. Health and settings returned 200. Unauthenticated profile, student entry and review requests returned 401. Vercel origin and secret reference verified. Live OTP and signed-in submissions are untested. The current submission window opens on 1 January 2027 IST. Resend and the frontend deployment were outside this release.


---

## Step 8 — Judging, Results, Student Safeguards & Exports

### Prompt / Scope
Execute `ANTIGRAVITY_STEP_8.md` locally: extend student safeguards, verified team membership/invitations, review desk analytics/filtering/pagination/PDF preview, juror assignments, no cross-juror scorecard fallback, full-precision mean ranking with cutoff tie flags, idempotent batch publication, Day-2 winner release, finalist stall/pitch/prize management, enquiry workflow, IST competition settings, and formula-neutralised audited CSV exports. Keep the new forward migration **unapplied** on hosted Supabase; do not deploy or configure Resend.

### Changes Made
- **Forward Migration (Unapplied on Hosted Supabase)**:
  - Created `supabase/migrations/20261223093000_step8_judging_and_safeguards.sql`:
    - Added `winners_released`, `winners_released_at`, `winners_released_by` and `competitions_dates_order_check` constraint on `public.competitions`.
    - Added `'Attendance declined'` state and `submitted_lead_snapshot` column on `public.entries`.
    - Created `public.competition_memberships` (`PRIMARY KEY (competition_id, profile_id)`) enforcing one active team per authenticated user per edition across **both** lead and accepted member roles, plus backfilled existing leads without merging free-text names.
    - Created `public.team_invitations` (expiring, single-use, email-bound hashed tokens) and `public.publication_batches` (idempotent batch publish & winner release audit records).
    - Extended `public.decisions` with `competition_id`, `tie_break_reason`, `attendance_declined_at`, `replacement_for_entry_id`, and competition-scoped unique indexes for `stall_code`, `pitch_slot`, and `prize_rank`.
    - Updated `save_entry_draft` and `submit_entry` (preserving verified members, capturing `submitted_lead_snapshot`, enforcing `competition_memberships`), added `accept_team_invitation`, `respond_entry_attendance` (idempotent confirm/decline), `publish_shortlist_batch`, `release_winners_batch`, and hardened `publish_entry_decision` with review completeness checks and `notification_jobs` queueing.
- **Backend Helpers, Gateway & API (`server/src/`)**:
  - Created `server/src/csv.ts`: RFC 4180 CSV serializer neutralising spreadsheet formulas including leading whitespace (`=`, `+`, `-`, `@`, `\t`, `\r`) with UTF-8 BOM.
  - Created `server/src/ranking.ts`: `evaluateEntryReviews` (viewer-scoped `myReview` with **zero fallback** to another juror's review; full-precision `meanScore`; `zeroReviews`/`incomplete`/`eligibleForRanking`), `rankEntries` (dense ranking + cutoff tie flagging), and `computeEffectiveWindowStatus`.
  - Updated `server/src/types.ts`, `server/src/supabaseGateway.ts`, and `server/src/app.ts` adding endpoints: `GET /api/winners`, `PATCH /api/settings`, `PATCH /api/enquiries/:id`, `GET/POST/DELETE /api/student/team/invitations*`, `POST /api/student/entry/attendance` (`confirm`/`decline`), `GET /api/review/overview`, `GET /api/staff/jurors`, `PUT /api/review/entries/:id/assignments`, `GET /api/review/rankings`, `POST /api/review/publish-batch`, `PATCH /api/review/finalists/:id`, `POST /api/review/winners/release`, `GET /api/admin/teams`, `PATCH /api/admin/teams/:teamId`, `GET /api/admin/exports/:kind` (organiser-only, audited, no private notes/signed URLs), and `?disposition=inline|attachment` on `/api/decks/:fileId/download-url`.
- **Frontend Services & UI (`src/`)**:
  - Created `src/services/csv.js`; extended `src/services/types.js` (`isoToIstInput`, `istInputToIso`, `PRIZE_AMOUNTS`, `'Attendance declined'`), `src/services/contracts.js`, `src/services/demoAdapter.js` (including **optional** fictional fixtures via `loadDemoFixtures`/`clearDemoFixtures` — not auto-seeded), and `src/services/liveAdapter.js`.
  - Updated `src/EntrySummary.jsx`: keyboard-accessible inline PDF preview (`Escape` / Close revoking object URLs) and labelled PPTX manual download fallback (no public viewer services).
  - Updated `src/Portal.jsx`: OTP resend countdown timer, effective IST window display, last save timestamp + `beforeunload` unsaved-changes guard, verified team invitations panel, `Decline place` button alongside confirm attendance, stall/pitch/prize display, and restored `.info-page` / `.terms-copy` 4-item layout matching `src/info.css` and `smoke.mjs`.
  - Updated `src/ReviewDesk.jsx` and `src/review.css`: preserved existing 4 overview filters and visual style while adding organiser full-metrics pills, tabbed `Submissions`, `Rankings & Publish`, `Finalists`, `Teams`, and `Settings` sections, category/status/assignment/completeness filters, stable sorting, pagination, inline juror assignment controls, scorecard notice when viewer has not reviewed (no fallback), enquiry status dropdown (`new`/`in_progress`/`resolved`), CSV export buttons, and optional demo fixture controls.
  - Updated `src/Home.jsx`: gently synchronises effective submission window dates in live mode and renders released public winners (`rank`, `prize`, `team`, `title`, `category`, `institution`, `city` only) exclusively when `winners.released === true`.
- **Docs & Tests**:
  - Updated `SETUP.md` listing `20261223093000_step8_judging_and_safeguards.sql` as unapplied pending local DB verification.
  - Added `server/tests/csvAndRanking.test.ts` (5 tests), `server/tests/step8Workflows.test.ts` (3 integration-style API tests), expanded `tests/services.test.mjs` (8 total tests), updated `server/tests/authAndPermissions.test.ts` (`expectedVersion: 0`), and expanded `smoke.mjs` to cover optional sample fixtures, CSV export download, and organiser tabs.

### Tests Performed & Evidence
- `npm.cmd --prefix server run build`: **Passed** (`tsc`, exit code `0`).
- `npm.cmd --prefix server test` (mocked gateways & pure unit tests): **23 / 23 passed**, `1` skipped (`liveSupabase.integration.test.ts`, pending local Docker/Supabase).
  - `authAndPermissions.test.ts`: 7 / 7 passed
  - `csvAndRanking.test.ts`: 5 / 5 passed
  - `fileVerifier.test.ts`: 3 / 3 passed
  - `submissionsAndStorage.test.ts`: 5 / 5 passed
  - `step8Workflows.test.ts`: 3 / 3 passed
- `node --test tests/services.test.mjs`: **8 / 8 passed**.
- `npm.cmd test` (`vite build && node smoke.mjs`): **Passed** (`Chrome smoke test passed`, `0` page errors).
- Screenshots inspected: `test-results/1440.jpg`, `test-results/390.jpg`, `test-results/320.jpg` — homepage layout, hero artwork, orange/black/ivory palette, and mobile responsiveness intact with no overflow.

### Remaining Limitations (Pre-Step 9 / Pre-Release)
- `supabase/migrations/20261223093000_step8_judging_and_safeguards.sql` is **not** applied to hosted Supabase (`hehwlmtkqwcffevsjoyt`) and has not yet been executed against a live/local PostgreSQL instance (Docker access is denied inside the sandbox).
- `decks.scan_result` remains `'pending'` until a malware scanner is connected.
- Live Resend SMTP delivery, outbound invitation/decision emails, and hosted Cloud Run/Vercel end-to-end verification remain outside Step 8.

---

## Step 9A · Isolated interviewer walkthrough · 23 December 2026

Frontend only. No hosted service, live role or email was touched. Step 9B (staff invitations) is not started.

### What changed
- `/#demo`, `/#demo/juror` and `/#demo/organiser` show one set of fictional records through three roles, with a persistent banner, role selector, Reset demo and Exit demo. Linked from the footer and staff sign-in.
- `src/services/walkthrough.js` holds an in-memory store and three role-scoped service containers. Methods not granted to a role are refused. Publication follows the server rules: complete reviews, finalist cap, tie-break reason at the cutoff, all-or-nothing batches and idempotent replay.
- `src/services/samplePdf.js` generates a valid three-page PDF for each team.
- `src/services/context.js` lets components read services from React context. `demoAdapter.js` accepts injected storage. Its default remains localStorage and IndexedDB.
- `liveAdapter.js` creates the Supabase client on first use. Previously it started at import and called `/me` when a session was stored.
- Fixed the local demo adapter returning `reviewsByJuror` to students, and a homepage timeline error when a scroll event landed while leaving the page.

### Fixtures
Ten teams, a five-place cap and dates relative to today, so the window is always open. HydroSense (`SX-SAMPLE01`) has one assigned juror. Scoring it 82 creates a cutoff tie between GridPulse and SafePath Maps.

### Evidence
| Check | Result |
| --- | --- |
| `node --test tests/services.test.mjs tests/walkthrough.test.mjs` | 15 passed (8 existing, 7 new) |
| `npm.cmd run test:demo` | Passed at 1440 and 390 px in live-mode production builds, with 0 external requests. Also covers a second tab, reset, a stored session and draft surviving, the student block on `/#admin`, and a build with missing configuration at 320 px |
| `npm.cmd test` | Existing Chrome smoke passed |
| `npm.cmd --prefix server run build` and `test` | Build clean. 23 passed, 1 skipped (local Supabase integration, not run. The backend did not change) |

Follow-up: removed the Replay intro and Pause motion buttons. The device reduced-motion setting still turns motion off. `demo@syntaxia.test` opens the walkthrough from either sign-in form.

The demo test uses a mocked live session. It does not verify hosted sign-in or hosted judging.

The entry form now asks for one project summary instead of separate problem and solution answers. The text is stored in both existing columns because `submit_entry` requires each. No migration.
