# Syntaxia

A responsive student innovation challenge frontend. Start with [PROJECT.md](PROJECT.md) for the product brief, research decisions and implementation order.

## Run locally

Use Node 22.18+ and npm. From a PowerShell terminal in this directory run

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the local address printed by Vite. Dependencies are already installed in the original Desktop checkout. Use npm.cmd run build to generate dist and npm.cmd run preview to serve the build. Run npm.cmd test with Google Chrome installed for a production build and a disposable Playwright session.

## Demo in three minutes

1. Select Register and enter team@example.org. Copy the six digits shown on screen. No email leaves the browser.
2. Fill in the team and idea. Attach a small fictional PDF, save the draft and reload. Continue, review, accept and submit.
3. Open Admin demo from the footer in the same browser and origin. Expand your team and download the deck. Enter four scores, save and publish Shortlisted.
4. Follow My entry and confirm attendance. Return to Admin demo to verify. Sign out from My entry. Close a private browsing session to discard its data.

Use fictional data only. Browser storage is shared across users of this profile. Admin demo is intentionally open and there is no authentication boundary. Drafts require an explicit save or Continue. Contact saves locally. Do not invite real applicants until the backend and privacy checks in PROJECT.md are complete.

## Files

- src/main.jsx — navigation, public sections and sample data
- src/Portal.jsx — demo persistence, verification, student, admin, contact and terms
- src/style.css — responsive layout and identity
- public/hero.png — original generated background without UI text
- smoke.mjs — production smoke test and local screenshots under test-results
