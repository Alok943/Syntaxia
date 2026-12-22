# Syntaxia — Infrastructure & Deployment Setup Guide

This guide configures an isolated production stack for **Syntaxia** across **Supabase**, **Resend**, **Render**, and **Vercel** without modifying unrelated projects or domains.

---

## 1. Resend (Transactional Email & SMTP for Supabase Auth)

1. Sign in to Resend and add/verify a dedicated sending domain or subdomain for Syntaxia (for example `notifications.yourdomain.com`) with the required SPF, DKIM, and DMARC DNS records. Do not modify existing unrelated Resend domains.
2. Create a **dedicated API key** scoped only to Syntaxia (with sending access for that domain):
   - Save this key for Render (`RESEND_API_KEY`) and for Supabase custom SMTP password.
3. Choose a verified sender address (for example `Syntaxia <noreply@notifications.yourdomain.com>`).

---

## 2. Supabase (Isolated Project, Schema, OTP Auth & Private Storage)

1. **Create a new isolated Supabase project** named `syntaxia-prod` (or `syntaxia-staging`) in the Mumbai (`ap-south-1`) region. Do not touch existing Supabase projects.
2. **Apply database migrations** in order via the Supabase SQL Editor or Supabase CLI (`supabase db push` / `supabase migration up`):
   - `supabase/migrations/202612220001_initial_schema.sql`
   - `supabase/migrations/202612220002_rls_and_storage.sql`
   - `supabase/migrations/202612220003_functions_and_seed.sql`
3. Verify that:
   - Row-Level Security (RLS) is enabled on all 12 tables under `public`.
   - The private Storage bucket `decks` exists (`public = false`, 20 MB limit).
   - `public.competitions` contains the `syntaxia-2027` row.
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
     - Set **Site URL** to your Vercel URL (e.g. `https://syntaxia.vercel.app`).
     - Add local and preview URLs to **Redirect URLs** if needed.
6. **Copy Project Keys** (Settings → API):
   - `Project URL` → `SUPABASE_URL` / `VITE_SUPABASE_URL`
   - `Publishable` / `anon` key → `SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `Service Role` / `secret` key → `SUPABASE_SERVICE_ROLE_KEY` (**Render backend only; never put in Vercel or `VITE_*`**)

---

## 3. Render (Node.js / Express / TypeScript API)

Deploy the backend from the `server/` directory **before** switching Vercel to live mode.

1. Create a new **Web Service** on Render connected to this repository:
   - **Root Directory**: `server`
   - **Build Command**: `npm ci && npm run build`
   - **Start Command**: `npm start`
2. Configure **Environment Variables** in Render (see `server/.env.example`):
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only)
   - `ALLOWED_ORIGINS` (set initially to `http://localhost:5173`, then add your Vercel domain `https://your-app.vercel.app` once deployed)
   - `RESEND_API_KEY`
   - `EMAIL_FROM`
   - `COMPETITION_ID=syntaxia-2027`
   - Note: Render injects `PORT` automatically.
3. Verify deployment by requesting `GET https://<your-render-service>.onrender.com/health` (must return `{"ok":true,"service":"syntaxia-api",...}`).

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
   - `VITE_SUPABASE_URL=<your-syntaxia-supabase-url>`
   - `VITE_SUPABASE_PUBLISHABLE_KEY=<your-syntaxia-publishable-key>`
   - `VITE_API_BASE_URL=<your-render-service-url>`
3. Deploy Vercel, then copy the deployed `https://...vercel.app` origin into Render's `ALLOWED_ORIGINS` environment variable and redeploy/restart Render.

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

## 6. Verification Checklist (Step 6)

- [ ] Request OTP from `#register` / `#signin` with an external test inbox and verify delivery via Resend SMTP (6-digit numeric code, no code shown on screen).
- [ ] Reload the page while signed in to verify session restoration; sign out and verify `#student` / `#admin` are inaccessible.
- [ ] Confirm `GET /me` returns `401` without a bearer token.
- [ ] Sign in as a `student` and verify `#admin` shows `Access restricted` and `GET /api/review/entries` returns `403`.
- [ ] Sign in as an unassigned `juror` vs assigned `juror` vs `organiser` and verify scoped entry/review access.
- [ ] Run local test suites:
  - `npm.cmd test` (demo smoke test)
  - `npm.cmd --prefix server run build`
  - `npm.cmd --prefix server test`
