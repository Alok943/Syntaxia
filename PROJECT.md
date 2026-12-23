# Syntaxia | Product and engineering handoff

## 1. Define success

A school or college team can explain a problem, submit a solution deck and track a decision. A reviewer can find the entry, read the deck and score it. An organiser can publish up to 100 finalists for a two-day Gurgaon expo. Show the entire journey in one demo.

The current repo implements the frontend with browser-only persistence. Production work begins at step 5. Keep the frontend runnable after every step. Never use the open admin demo with real participant data.

### Competition facts and assumptions

- Use the later two-month submission window from the interview. Online evaluation belongs to stage one. Stage two includes presentations and stalls on day one, then culture, results and awards on day two.
- First ₹1,00,000, second ₹50,000 and third ₹30,000. Total ₹1,80,000.
- Placeholder dates in 2027, eligibility across India, free entry, teams of one to four, a 20 MB PDF/PPTX limit, scoring weights and three sample speakers are demo choices. The jury carousel features 20 real public figures as examples only. Their participation is unconfirmed. Replace the sample lineup with confirmed participants before launch. Portrait sources and licences are in `src/programme.js` and the Photo credits panel.
- The interviewer requested two deliverables and described only one. Proposed second item is a concise process case study. Confirm with Palak before treating that as agreed.

## 2. Research and design decisions

| Reference                                                                        | Observation                                           | Decision for Syntaxia                                                     |
| -------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| [Samsung India Solve for Tomorrow](https://www.samsung.com/in/solvefortomorrow/) | Winning projects give students concrete examples      | Show students with prototypes in the lead artwork                         |
| [INSPIRE MANAK](https://www.inspireawards-dst.gov.in/)                           | School eligibility and nominations are explicit       | Explain eligibility up front and allow direct student registration        |
| [Diamond Challenge](https://diamondchallenge.org/competition/)                   | Dated rounds and submission rules                     | Separate entry, evaluation and live dates. Show file limits before upload |
| [Technovation Girls](https://technovationchallenge.org/)                         | Community support is visible                          | Put help, FAQs and contact within reach before registration               |
| [Hult Prize](https://www.hultprize.org/)                                         | Finalist storytelling and a clear competition journey | Explain what the Gurgaon finalists actually do                            |

### Prompt and critique record

The first concept used oversized blue typography. Feedback rejected both choices. Four quieter design studies then felt too minimal. A second round paired richer imagery with more restrained typography. Syntaxia combines Form/Future’s orange glass with What If?’s monochrome portraits. The final critique removed the chrome X in the centre. Retain the small navigation mark.

Actual art prompt excerpt from the final iteration

> Pure black #080808 negative space across ENTIRE middle 48% for adding text later, empty from top to bottom. REMOVE ALL TEXT, X symbols, logos, headers, buttons, stats, bottom strip, UI and all lettering.

Result — the hero artwork is independent of the headline, registration link and statistics. The mobile layout stacks the copy above the portraits. Keep all essential text in HTML. Figtree and Space Grotesk ship locally. Use the dark, orange and ivory palette in src/style.css. Reserve decorative treatments for the public page.

## 3. Inspect the working frontend

Follow README.md. React and Vite support a static frontend handoff. Hash navigation keeps links usable without server rewrites. The earlier Next.js proposal was optional. A separate service can implement persistence without a frontend rewrite.

| Route                                      | Behaviour                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| #home, #challenge, #timeline, #prizes, #jury, #faqs | Scroll to competition information, page through profiles, expand rules                           |
| #register, #signin                         | Email and visible five-minute demo code with resend                                              |
| #student                                   | Team → idea and deck → review → locked receipt → decision → attendance                           |
| #admin                                     | Open demo dashboard, search, deck download, scoring, decisions, submission switch, contact inbox |
| #contact, #terms                           | Local enquiry and sample rules                                                                   |

## 4. Establish the baseline

Run npm.cmd test. Review test-results/1440.jpg, 390.jpg and 320.jpg. The test uses a synthetic file for transport checks only. Also open a real sample PDF manually when integrating storage. Test a 20 MB boundary, a larger file, empty file, unsupported extension, expired code, offline retry, duplicate click and keyboard-only use. Record observed results separately from planned checks.

## Deployment architecture

Step 5 is recorded as complete in [IMPLEMENTATION_LOG.md](IMPLEMENTATION_LOG.md). Continue with step 6 from the existing src/services contracts. Preserve demoAdapter.js and the UI. The following is the target setup, pending provisioning.

| Service | Responsibility |
| --- | --- |
| Vercel | Serve the Vite frontend. Build with npm run build and publish dist. Keep the existing hash routes. |
| Supabase | Issue and verify email OTPs, maintain sessions, store competition records in Postgres and decks in a private Storage bucket. |
| Resend | Deliver Supabase Auth messages through custom SMTP. Render uses the Resend API separately for receipts, shortlist announcements and contact notifications. |
| Render | Run a Node API in server/ for protected submission, evaluation, upload authorisation, publication and email workflows. Keep the API stateless. |

### Configuration boundaries

- Vercel public build settings — VITE_APP_MODE=live, VITE_DISABLE_DEMO=true, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY and VITE_API_BASE_URL. Wire the live factory before switching modes. Missing settings must show a setup error.
- Render runtime settings — SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, ALLOWED_ORIGINS, RESEND_API_KEY and EMAIL_FROM. Use the assigned PORT. Add a backend-only Supabase secret only for jobs requiring elevated privileges. Keep ordinary queries scoped to the signed-in user.
- Supabase Auth settings — configure Resend SMTP with a verified sender, a dedicated credential and a numeric code template. Configure the deployed site URL and approved callbacks. Keep SMTP credentials out of the frontend and Git.
- Keep local, preview and production data separate. Use placeholder values in example files. Use an isolated Syntaxia project to avoid touching existing applications.

### Integration order for Antigravity

1. Extend src/services/index.js with a live adapter matching contracts.js. Connect the student login and a protected staff sign-in to Supabase Auth. Resend only delivers the code. Remove visible demo codes and open admin access in live mode.
2. Add a Render API with GET /health and GET /me. Validate the bearer token and resolve the role from trusted records. Verify 401 for no session and 403 for a student attempting staff actions. Implement and test the row policies before exposing any records.
3. Authorise uploads through Render. Send file bytes directly to a private staging path in Supabase Storage. Validate the uploaded file before attaching it to a team. Use short-lived download access for authorised readers. Never store decks on Render's filesystem.
4. Use database transactions for submission and shortlist publication. Persist notification jobs with unique event IDs in the same transaction. Send through Resend after commit, record delivery attempts and retry without duplicating messages or reverting a decision.
5. Deploy the API on Render first, set its URL on Vercel, then configure approved frontend origins on Render. Check the complete flow with two test inboxes and separate browser profiles. Keep real participant intake closed until step 9 passes.

## 5. Antigravity task 1 — isolate data access

Copy this prompt into Antigravity with this folder open.

> Read README.md, PROJECT.md and smoke.mjs. Preserve the existing visual layout, hero asset and routes. Implement only step 5. Extract auth, entries, deck storage, competition settings and enquiries behind asynchronous services. Keep the current local implementation for demo mode. Add typed data contracts or JSDoc, loading, retry and empty states. Keep private review data out of student responses. Run npm.cmd test, inspect the screenshots, report files changed and any remaining failures. Stop before configuring external services.

After each step, give Antigravity the next numbered section, request the smallest reviewable change and require a reproducible test. Keep a log of the prompt, observed defect, correction and evidence. Preserve the demo adapter for regression tests. Make production fail closed if backend configuration is missing.

## 6. Antigravity task 2 — authentication and permissions

Use Supabase Auth with Resend SMTP and a Render API. Create or select a dedicated Syntaxia project, version migrations, and document the project URL and publishable key in .env.example. Keep privileged credentials exclusively server-side. Use email OTP delivery, a real numeric email template, expiry, resend cooldown, attempt limits, logout and session restoration. Check delivery to an external test inbox. Remove the on-screen code in live mode.

Provision organiser and juror roles through a trusted admin process. Restrict routes and enforce equivalent permissions at the data layer. Enable row-level policies and private storage policies. Test with two unrelated students, an assigned juror, an unassigned juror and an organiser. Verify that direct requests cannot bypass permissions. Never accept role changes from registration fields.

## 7. Antigravity task 3 — persistence and uploads

| Entity                   | Fields and invariants                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| competitions             | id, title, opens_at, closes_at, review_end, finale dates, finalist cap, manual close, upload limits, rubric                                |
| profiles and roles       | auth id, name, institution, city, education level, controlled role, guardian consent record where applicable                               |
| teams and members        | competition id, lead id, team name, individual members and invitation status. One membership per person per edition                        |
| entries                  | unique team id, title, problem, solution, optional HTTP(S) URL, deck id, state, version, submitted_at, terms version and consent timestamp |
| decks                    | private object path, owner, name, MIME type, bytes, creation time and scan result                                                          |
| assignments and reviews  | entry id, juror id, four bounded integer scores, private notes, reviewed_at. Unique per assignment                                         |
| decisions and attendance | entry id, decision, actor, published_at, confirmation timestamp, prize rank                                                                |
| enquiries and audit log  | sender, message, status. Record administrative changes separately with actor and time                                                      |

Save drafts with conflict handling. Validate file type, actual content and size on the server. Store each file under a unique path and use short-lived authorised downloads. Delete stale replacements after a successful save. Recover from failed uploads without losing the earlier deck. Submit in one idempotent transaction using server time, a complete team, consent and a valid deck. Display a receipt ID and timestamp. Prevent edits after submission.

## 8. Antigravity task 4 — evaluation and finale

Add a juror view within management. Assign entries, record clarity /20, originality /25, feasibility /25 and impact /30. Aggregate completed reviews by mean and flag incomplete reviews or ties for organisers. Allow a preview before publication. Enforce the 100-team cap transactionally. Send notifications only after publication and keep notes private. Add controlled date configuration, team filters, CSV export and enquiry handling.

State sequence — draft → submitted → in review → shortlisted or not selected. Shortlisted teams may confirm or decline. Record stall and pitch slots. Publish first, second and third only after day two approval. Preserve the shortlist and audit changes.

## 9. Antigravity task 5 — release checks

- Verify real OTP, reload and logout. Test access between accounts, private downloads, deadlines in IST, concurrent final submissions and finalist 101.
- Test keyboard navigation, readable contrast, mobile uploads, slow networks and server errors. Run the demo smoke test and separate live integration tests with fictional accounts.
- Replace provisional dates, sample profiles and rules. Obtain organiser review of privacy, guardian permission, data retention and deletion. Route contact requests to an authorised inbox.
- For a static demo, build with npm run build and serve dist. For live use, configure production keys, permitted origins and email delivery, disable the demo adapter and verify the deployed site from another device. Never publish a privileged key.
- Prepare a demo URL or artifact plus a short case study. Show research decisions, the discarded central X, screenshots, a student journey, reviewer scoring and test results. Record any remaining simulated capability explicitly.
