# Syntaxia — Infrastructure & Deployment Setup Guide

This guide configures the **Syntaxia** production stack across **Supabase**, **Resend**, **Google Cloud Run**, and **Vercel** without modifying unrelated projects or domains.

---

## 1. Resend (Transactional Email & SMTP for Supabase Auth)

1. Sign in to Resend and add/verify a dedicated sending domain or subdomain for Syntaxia (for example `notifications.yourdomain.com`) with the required SPF, DKIM, and DMARC DNS records. Do not modify existing unrelated Resend domains.
2. Create a **dedicated API key** scoped only to Syntaxia (with sending access for that domain):
   - Save this key for Cloud Run (`RESEND_API_KEY`) and for Supabase custom SMTP password.
3. Choose a verified sender address (for example `Syntaxia <noreply@notifications.yourdomain.com>`).

---

## 2. Supabase (Project `hehwlmtkqwcffevsjoyt`, `eu-west-1`)

1. Use the existing dedicated **Syntaxia** Supabase project (`hehwlmtkqwcffevsjoyt`, region `eu-west-1`). Do not reset the database, replay applied migrations, or touch unrelated projects.
2. **Migration status**:
   - Already applied on the hosted project:
     - `supabase/migrations/20261222155355_initial_schema.sql`
     - `supabase/migrations/20261222155439_rls_and_storage.sql`
     - `supabase/migrations/20261222155511_functions_and_seed.sql`
     - `supabase/migrations/20261223035002_step7_reliable_submissions.sql`
   - Pending review / application (Step 8 forward migration — **unapplied on hosted Supabase**):
     - `supabase/migrations/20261223093000_step8_judging_and_safeguards.sql`
3. Verify that:
   - Row-Level Security (RLS) is enabled on all public tables (`competitions`, `profiles`, `teams`, `team_members`, `decks`, `deck_uploads`, `entries`, `assignments`, `reviews`, `decisions`, `enquiries`, `audit_logs`, `notification_jobs`).
   - The private Storage bucket `decks` exists (`public = false`, 20 MiB limit).
   - `public.competitions` contains the `syntaxia-2027` row.
   - Note: `decks.scan_result` remains `'pending'` until a malware scanning worker is connected (Step 7 verifies file size and PDF/PPTX structure only).
4. **Configure Supabase Auth → Custom SMTP (Resend)**:
   - Enable **Custom SMTP**.
   - **Host**: `smtp.resend.com`
   - **Port**: `465` (SSL) or `587` (STARTTLS)
   - **Username**: `resend`
   - **Password**: `<RESEND_API_KEY>`
   - **Sender email**: `noreply@notifications.yourdomain.com`
   - **Sender name**: `Syntaxia`
5. **Configure Email OTP Template & Security Limits**:
   - In **Authentication → Email Templates → Magic Link / One-Time Password**, update the template to display the 6-digit numeric code `{{ .Token }}` (not a clickable link) with 5-minute expiry wording:
     ```html
     <p>Your Syntaxia verification code is:</p>
     <h2 style="letter-spacing: 4px;">{{ .Token }}</h2>
     <p>This code expires in 5 minutes. If you did not request it, ignore this email.</p>
     ```
   - In **Authentication → Sign In / Providers → Email**:
     - Enable Email OTP / Confirm email.
     - Keep OTP expiry at `300` seconds (5 minutes) and enforce rate limits / resend cooldown (`60` seconds).
   - In **Authentication → URL Configuration**:
     - Set **Site URL** to your Vercel URL (e.g. `https://syntaxia1.vercel.app`).
     - Add local (`http://localhost:5173`) and preview URLs to **Redirect URLs** if needed.
6. **Copy Project Keys** (Settings → API):
   - `Project URL` → `SUPABASE_URL` / `VITE_SUPABASE_URL`
   - `Publishable` / `anon` key → `SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `Service Role` / `secret` key → `SUPABASE_SERVICE_ROLE_KEY` (**Cloud Run backend only; never put in Vercel or `VITE_*`**)

---

## 3. Google Cloud Run (Node.js / Express / TypeScript API)

Deploy the stateless backend from the `server/` directory **before** switching Vercel to live mode.

1. Build and deploy `server/` to **Cloud Run** (for example via `gcloud run deploy syntaxia-api --source server --region asia-south1 --allow-unauthenticated` or a `Dockerfile` running `npm ci && npm run build` and `npm start`):
   - Cloud Run injects `PORT` automatically (Express listens on `process.env.PORT || 4000`).
   - Do not store uploaded decks on Cloud Run's local filesystem; uploads stream directly from the browser to Supabase Storage via signed URLs.
2. Configure **Runtime Environment Variables / Secrets** on Cloud Run (see `server/.env.example`):
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only secret via Secret Manager)
   - `ALLOWED_ORIGINS` (include `https://syntaxia1.vercel.app` and `http://localhost:5173` for local dev)
   - `RESEND_API_KEY` (server-only secret via Secret Manager)
   - `EMAIL_FROM`
   - `COMPETITION_ID=syntaxia-2027`
3. Verify deployment by requesting `GET https://<your-cloud-run-service-url>/health` (must return `{"ok":true,"service":"syntaxia-api",...}`).

---

## 4. Vercel (Vite Frontend)

1. Import the repository into Vercel:
   - **Root Directory**: `.` (repository root)
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
2. Configure **Environment Variables** in Vercel (see `.env.example`):
   - `VITE_APP_MODE=live`
   - `VITE_DISABLE_DEMO=true`
   - `VITE_SUPABASE_URL=https://hehwlmtkqwcffevsjoyt.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY=<your-syntaxia-publishable-key>`
   - `VITE_API_BASE_URL=<your-cloud-run-service-url>`
3. Deploy Vercel, then confirm its exact `https://...vercel.app` origin is listed in Cloud Run's `ALLOWED_ORIGINS` environment variable.

---

## 5. Provisioning Organiser & Juror Roles (Trusted Server Process)

Registration via `#register` or `#signin` always assigns the `student` role and ignores any client role inputs. To promote an account to `juror` or `organiser`:

1. Have the staff member sign in once on `#admin` (or `#signin`) via email OTP so their `auth.users` and `public.profiles` rows exist.
2. From a secure local shell with `server/.env` configured (containing `SUPABASE_SERVICE_ROLE_KEY`), run:
   ```powershell
   npm.cmd --prefix server run provision-role -- --email staff@example.org --role organiser
   ```
   Or update `public.profiles` directly inside the Supabase SQL Editor (running as `postgres`):
   ```sql
   update public.profiles
   set role = 'juror'
   where email = 'juror@example.org';
   ```
3. To assign an entry to a juror, insert a row into `public.assignments` (`entry_id`, `juror_id`).

---

## 6. Verification Checklist (Steps 6–8)

- [x] Applied Step 7 through Supabase MCP and verified grants and RLS.
- [ ] Review and apply `supabase/migrations/20261223093000_step8_judging_and_safeguards.sql` (do not apply until tested against a local/disposable database).
- [ ] Run Step 8 live integration checks (`RUN_LIVE_DB_TESTS=1`) against a disposable local Supabase stack (`supabase start`).
- [ ] Request OTP from `#register` / `#signin` with an external test inbox and verify delivery via Resend SMTP (6-digit numeric code, no code shown on screen).
- [ ] Reload the page while signed in to verify session restoration; sign out and verify `#student` / `#admin` are inaccessible.
- [ ] Confirm `GET /me` returns `401` without a bearer token and `403` for a student on `/api/review/entries`.
- [ ] Test live PDF/PPTX upload, replacement failure recovery, stale-tab conflict reload, and idempotent submission receipt in IST.
- [ ] Verify Step 8 organiser tabs (`Rankings & Publish`, `Finalists`, `Teams`, `Settings`), CSV exports, PDF preview, and verified team invitations.
- [ ] Run local test suites:
  - `npm.cmd --prefix server run build`
  - `npm.cmd --prefix server test`
  - `node --test tests/services.test.mjs`
  - `npm.cmd test`

## Interviewer walkthrough

Open `/#demo`. It needs no account, API or configuration and works in live builds. Sample changes stay in that tab and clear on refresh. Entering `demo@syntaxia.test` at either sign-in form opens the same sample without a code. It is not an account and reaches no live data. Run `npm.cmd run test:demo` to check it (requires Chrome).
