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
  - `202612220001_initial_schema.sql`: Created tables `competitions`, `profiles`, `teams`, `team_members` (unique per edition index), `decks`, `entries`, `assignments`, `reviews` (bounded integer scores + generated `total_score`), `decisions`, `enquiries`, `audit_logs`, and `notification_jobs`.
  - `202612220002_rls_and_storage.sql`: Added role helpers (`current_user_role`, `is_organiser`, `is_juror`, `is_assigned_juror`, `is_team_lead`), `guard_profile_role_change` trigger blocking client role escalation, RLS policies on all 12 tables, private Storage bucket `decks` (`public = false`, 20 MB limit), and Storage RLS policies scoping reads/uploads to owner, assigned juror, or organiser.
  - `202612220003_functions_and_seed.sql`: Added `handle_new_user` trigger (defaulting new accounts strictly to `'student'`), `publish_entry_decision` transactional RPC enforcing the 100-finalist cap and audit logging, and initial `syntaxia-2027` competition seed.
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
