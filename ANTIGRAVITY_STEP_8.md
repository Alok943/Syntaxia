# Syntaxia · Step 8 · Judging, results and student safeguards

## Start here

Implement this step in the current Syntaxia repository. Preserve the existing public design, new ReviewDesk and student work, including uncommitted edits. Read PROJECT.md, IMPLEMENTATION_LOG.md, SETUP.md, src/Portal.jsx, src/ReviewDesk.jsx, src/EntrySummary.jsx, both adapters and server/src/{app,supabaseGateway,types}.ts. Trace the four applied migrations. The Step 7 version is 20261223035002. Never replay or edit applied migrations. Use a new forward migration and an isolated local database for this work.

Keep the existing Vite, Express, Supabase and Cloud Run architecture. Leave Resend, hosted SQL, deployment and unrelated projects alone. Keep demo data local. No real invitations or notifications. Run baseline tests first. Record findings and changes by milestone in IMPLEMENTATION_LOG.md.

## 1. Protect the student journey

| Scenario | Existing behaviour | Step 8 acceptance check |
| --- | --- | --- |
| Expired OTP | Error and resend. Live adapter throttles resends for 60 seconds. | Display remaining wait, preserve email, allow retry and reject expired codes. Supabase controls actual expiry. Keep demo PINs out of live mode. |
| Interrupted session | Save draft and Continue persist checkpoints. | Show last save time, warn before losing unsaved changes, recover after sign-in. Restore saved progress without silently replacing newer work. |
| Draft conflicts | Expected versions protect saves. | Two tabs cannot overwrite each other. Preserve unsaved text during recovery. |
| Replace deck | A verified replacement becomes attached on save. | Keep the old deck through validation or save failure. Preserve version and receipt protections. |
| Duplicate membership | A lead is unique per competition. Other names lack verified identities. | Replace free-text-only membership with verified invitations. Enforce one active team per authenticated person per edition across both lead and member roles. |
| Deadline | Server checks the window on final submission. | Show IST dates and the effective status, including manual closure. Keep saved work accessible. Opening manually must respect dates. |
| Invalid upload | PDF/PPTX, 1 byte to 20 MiB, server checks format. | Test zero, exact limit, limit plus one, corrupt files and failed upload retry. Format verification and malware scanning are separate. |
| Duplicate submit | Retry key returns one receipt and one notification job. | Preserve the key through network ambiguity. Test concurrent requests, lost response and reload. |
| Locked entry | Final submissions cannot be edited through the student workflow. | Reject edits through API and database, including attachments. Preserve the submitted lead details even if their profile changes. |
| Shortlisted | Student can confirm attendance in Gurgaon. | Add decline and show a confirmed slot and stall once allocated. Handle repeat clicks safely. |

Use a single transactional membership rule for leads and accepted members, including concurrent acceptance. Keep pending invitations distinct. Do not infer identity from names or auto-merge historical rows. Use expiring, single-use invitations bound to the verified recipient. Provide a local acceptance fixture. Limit teams to four including the lead. Retain original draft data and report unresolved roster identities before enforcing submission eligibility.

## 2. Extend the review desk

1. **Staff access.** Reuse OTP and trusted profile roles. Protect the API, database and UI. Students cannot grant roles. Jurors see only assigned submitted entries and their own reviews. Organisers manage assignments. Keep public sample profiles separate from authenticated staff. Test direct requests and sign-out.
2. **Overview.** Keep the four existing filters. Add registered teams, drafts, submitted, unassigned, incomplete, fully scored, selected, declined and confirmed counts for organisers. Compute totals across all pages. Never expose drafts to jurors.
3. **Teams and students.** Add an organiser directory with team details, roster status, education level, lead and submission state. Support correcting permitted metadata with reason and audit history. Protect locked work. Prevent staff exports from disclosing unnecessary student data.
4. **Search.** Retain team, title and receipt search. Add category, status, assignment and review-completeness filters with pagination, stable sort, reset, empty state and retry. Preserve unsaved scoring changes while filtering.
5. **Deck preview.** Keep private downloads. Add keyboard-accessible PDF preview via authorised short-lived access, revoke object URLs on close, handle expiry, and offer a manual PPTX download fallback. Never pass decks to public viewer services. Label the fallback accurately.
6. **Evaluation.** Add assignment, reassignment and progress controls. Retain clarity 20, originality 25, feasibility 25 and impact 30. Require bounded integers and private remarks per reviewer. Distinguish an organiser's own review from another juror’s score. The current gateway can fall back to another review when pre-filling the scorecard. Remove that fallback. Keep juror comments private.
7. **Ranking.** Rank by full-precision mean of eligible completed reviews. Document the proposed rule that every assigned juror must score before ranking. Flag zero reviews, partial coverage and ties at the cutoff. Leave tie resolution to an organiser with an audited reason. Never auto-publish.
8. **Decisions.** Preserve shortlist and non-selection. Enforce completeness, role, competition, state and remaining capacity on the server and inside the database transaction. The current UI score gate alone is insufficient. Count confirmed teams towards the cap. Test concurrent attempts at place 100.
9. **Publication.** Add a private review preview, confirmation with counts and exclusions, and idempotent batch publication. Separate the student-visible shortlist from day-two prize results. Allow a public winners view only after explicit release with approved team and project fields. Do not expose student emails, reviewer notes or unreleased decisions. Queue one notification per published outcome without sending it.
10. **Finalists.** Track attendance, assign unique expo stalls and non-overlapping pitch slots, and allocate first, second and third to distinct eligible teams. Show the two-day schedule and awards of ₹1,00,000, ₹50,000 and ₹30,000. Make declines and replacements auditable.
11. **Contact and settings.** Extend the read-only organiser inbox with new, in-progress and resolved states. Add validated IST date controls, finalist cap, file limit and rubric controls. Retain manual close. Reject inconsistent dates, a cap below confirmed selections and rubric changes that invalidate existing scores. Synchronise public dates with effective settings. Seed a currently open competition only in isolated tests.
12. **CSV.** Export filtered submissions, rankings and confirmed finalists for organisers only. Include consistent headers, UTF-8, escaped quotes and line breaks. Neutralise spreadsheet formulas and test leading whitespace, commas and Unicode. Exclude signed URLs, private notes and secrets. Audit each export.

## 3. Demonstrate and verify

Keep demo and live adapters compatible. In demo mode supply optional fictional fixtures covering incomplete reviews, a tie, a finalist and a decline. Do not seed a hosted project. Preserve the empty-state path. Ensure mobile, keyboard, loading, error and unauthorised states work.

Run from the repository root in PowerShell.

```powershell
npm.cmd --prefix server run build
npm.cmd --prefix server test
node --test tests/services.test.mjs
npm.cmd test
```

Run server/tests/liveSupabase.integration.test.ts with RUN_LIVE_DB_TESTS=1 and the disposable local stack's URL and keys. Keep its localhost guard. Exercise two leads, a member, two jurors and an organiser. Test role separation, membership races, shortlist capacity, attendance, score privacy, preview access, publish retries and CSV permissions. Use email doubles. Add browser checks for a complete student → juror → organiser → student journey and phone layouts.

## 4. Return evidence

Report files changed, migration name, test counts, screenshots and any skipped cases. Separate local evidence from production checks. Update SETUP.md and IMPLEMENTATION_LOG.md. Provide a short demo script and list which claims in Syntaxia-Feature-Brief.pdf can be upgraded with supporting tests. Keep that PDF as the Step 7 snapshot until the next review. Stop before hosted migration, SMTP, deployment or Step 9.
