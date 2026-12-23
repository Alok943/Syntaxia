# Syntaxia · Step 7 · Reliable submissions and private decks

## Start here, Antigravity

Implement this step in the existing Syntaxia repository. Preserve the current homepage, responsive layout, routes, demo adapter and unrelated working tree changes. Read PROJECT.md, IMPLEMENTATION_LOG.md, SETUP.md and the files below. This handoff supersedes earlier instructions to provision a new project, rerun SQL or deploy on Render.

**Finish line** — A student can save a draft, resume it, replace a deck, submit exactly once and get the same receipt after a retry. Only authorised people can download the deck. An invalid upload or failed transaction leaves the previous draft intact.

## What is already done

- Step 6 added the live adapter, Express API, Supabase gateway and auth tests. The previous log records passing local tests. Live login and end-to-end permissions still need verification.
- Supabase project Syntaxia (hehwlmtkqwcffevsjoyt, eu-west-1) already has all three migrations. MCP verified 12 public tables with RLS, 27 public policies, private decks storage, a 20 MiB limit and competition syntaxia-2027. Only the backend service role may invoke publish_entry_decision among the application roles.
- Applied versions in supabase/migrations are 20261222155355_initial_schema, 20261222155439_rls_and_storage and 20261222155511_functions_and_seed. Keep these versions and the local permission fixes. Do not restore the old filenames, edit applied SQL, reset the database or replay migrations.
- Target stack is Vercel for Vite, Cloud Run for server/, Supabase for Auth, Postgres and Storage, and Resend for email. The Vercel project exists. Live configuration is unverified. Keep secrets out of browser code, Git, test output and screenshots.
- Resend SMTP, live deployments and real email delivery are separate work. Use test doubles for email. Implement locally, prepare any incremental migration for review and test it against an isolated local database where available. Do not change the hosted project in this step.

## 1. Trace the current contract

Follow src/Portal.jsx → src/services/contracts.js and liveAdapter.js → server/src/app.ts → server/src/supabaseGateway.ts → migrations. Compare with demoAdapter.js. Run the baseline commands below. Record pre-existing failures independently. Keep the demo usable without live credentials. Do not silently fall back to demo on a live error.

## 2. Verify files before accepting them

The current confirmDeckUpload checks a path prefix and writes scan_result = clean using client-supplied metadata. An upload confirmation needs evidence from Storage.

- Keep the existing authorise → direct signed upload → confirm flow. Bind the generated path to the signed-in user and a short-lived upload authorisation. Never trust a user ID in a request body.
- At confirmation verify that the object exists, belongs to this upload, and has a measured size from 1 through 20,971,520 bytes. Inspect actual content for PDF or PPTX, including the presentation structure inside a bounded ZIP reader. Reject corrupt or mismatched files. Prevent replacement of verified bytes.
- Distinguish format verification from malware scanning. Never record a clean scan without a scanner verdict. If scanning is unavailable, explicitly model the verification state and document the live-release limitation.
- Check database grants and storage policies as well as API routes. Prevent clients from self-approving deck records, linking another team's deck, or deleting a locked deck. Keep downloads private and short-lived. Authorise the owner, assigned jurors for submitted entries and organisers.
- Keep the prior deck until its replacement is verified and the draft update commits. Clean up abandoned uploads without deleting referenced objects. Show meaningful progress, errors and retry controls.

## 3. Make saves and submission atomic

Current upsertTeamAndDraft uses separate writes. Incrementing version alone does not detect conflicts.

- Generate a new forward migration with the Supabase CLI for required grants, constraints and transactional functions. Keep privileged operations narrowly scoped, revoke default public execution, fix search paths and enforce actor identity. Preserve the existing role guard and backend-only publication function.
- In one transaction validate ownership and current state, compare the expected version, update team, roster, profile and entry, and return the new version. Check every database error. Never lose a roster on a failed replacement. A stale tab gets HTTP 409 and a reload option with unsaved text preserved.
- Allow partial drafts. For final submission require one lead and at most three additional members, required team and idea fields, valid optional HTTP(S) URL, verified owned deck and explicit accepted terms with version and timestamp. Handle guardian consent where applicable.
- Use database time and the configured opening, closing and manual-close values inside the transaction. Seeded dates are provisional. Use a controlled test clock or local fixtures for open and closed windows.
- Lock the relevant rows. Prevent direct client writes from bypassing final validation. Persist a stable public code and submitted timestamp. A replay after a lost response must return the original receipt without changing the entry or issuing another notification.
- Inspect the existing email call in app.ts. Persist one notification_jobs event per receipt in the same transaction. Remove duplicate delivery paths. A provider failure must leave the receipt available and the job retryable. No real outbound mail in tests.
- Show receipt ID, submitted time in IST and locked status after reload. Keep staff notes and scores out of student responses.

## 4. Fix one integration mismatch

submitEnquiry currently uses an anonymous insert followed by a select. The schema permits anonymous insert only. Return a minimal success acknowledgement without reading back inbox rows. Match the adapter and UI to the response. Keep the inbox organiser-only.

## 5. Prove the result

Run from the repository root in PowerShell.

```powershell
npm.cmd --prefix server run build
npm.cmd --prefix server test
node --test tests/services.test.mjs
npm.cmd test
```

Add focused automated coverage. Existing demo smoke tests alone cannot verify live database permissions.

| Scenario | Required evidence |
| --- | --- |
| Valid PDF and PPTX, exact size limit, empty, oversized, spoofed and missing objects | Only valid files can reach the approved state |
| Two unrelated students, assigned and unassigned jurors, organiser | Correct download access and denied direct writes through database and storage policies |
| Replace a deck, fail a save, refresh, then retry | Earlier draft and attachment remain usable |
| Two tabs edit one version | One succeeds, the other sees a conflict |
| Before opening, at closing, after closing, manual closure | Consistent server enforcement with documented boundary |
| Double click or lost response, email unavailable | One locked entry, one receipt code, one notification job |
| Anonymous contact and inbox read | Submission succeeds, inbox stays private |

Record which tests used mocks and which used a real local Postgres or Storage instance. If local infrastructure is absent, complete the independent tests and provide a runnable integration suite with explicit prerequisites. Mark unexecuted cases as pending.

## 6. Handoff

Update IMPLEMENTATION_LOG.md with changes, test counts, failures and outstanding checks. Correct outdated setup instructions in SETUP.md for the existing database and Cloud Run target. Keep any new SQL unapplied on the hosted project. Report the migration filename, review risks and one next action. Stop before Step 8, SMTP setup or deployment.

