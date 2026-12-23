// Interview walkthrough against live-mode production builds. Every external request is blocked
// and counted, so this never reaches a real service.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { preview } from "vite";

const run = promisify(execFile);
const LIVE = {
  VITE_APP_MODE: "live",
  VITE_DISABLE_DEMO: "true",
  VITE_SUPABASE_URL: "https://sample-ref.supabase.co",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  VITE_API_BASE_URL: "https://api.sample.test",
};
const BLANK = Object.fromEntries(Object.keys(LIVE).map((key) => [key, ""]));
async function serve(name, env) {
  const outDir = `test-results/build-${name}`;
  await run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", outDir], {
    env: { ...process.env, ...BLANK, ...env },
  });
  return preview({ build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
}
const servers = await Promise.all([
  serve("live", LIVE),
  serve("unconfigured", { VITE_DISABLE_DEMO: "true" }),
]);
const [liveUrl, unconfiguredUrl] = servers.map((s) => s.resolvedUrls.local[0]);
const browser = await chromium.launch({ channel: "chrome" });

const SESSION_KEY = "sb-sample-ref-auth-token";
const SESSION = JSON.stringify({
  access_token: "e30.e30.e30",
  refresh_token: "sample",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: "real-user", email: "real@example.org" },
});

async function open(viewport, { session = false } = {}) {
  const context = await browser.newContext({ viewport });
  const external = [];
  const errors = [];
  await context.route(
    (url) => url.hostname !== "127.0.0.1" && url.protocol.startsWith("http"),
    (route) => {
      external.push(route.request().url());
      if (route.request().url().endsWith("/me")) {
        return route.fulfill({
          headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          json: { userId: "real-user", email: "real@example.org", role: "student" },
        });
      }
      return route.abort();
    },
  );
  if (session) {
    await context.addInitScript(
      ([key, value]) => {
        if (window !== top || localStorage.getItem(key)) return; // skip the PDF frame
        localStorage.setItem(key, value);
        localStorage.setItem("entries", '[{"id":"SX-REALDRAFT"}]');
      },
      [SESSION_KEY, SESSION],
    );
  }
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  return { context, page, external, errors };
}

const stored = (page) => page.evaluate(() => JSON.stringify({ ...localStorage }));
const databases = (page) => page.evaluate(async () => (await indexedDB.databases()).length);

async function walkthrough(name, viewport) {
  const { context, page: p, external, errors } = await open(viewport, { session: true });
  const role = (label) =>
    p.getByRole("navigation", { name: "View demo as" }).getByRole("link", { name: label }).click();
  const fits = async (step) => {
    await p.screenshot({ path: `test-results/demo-${name}-${step}.jpg` });
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${name} ${step} overflows`,
    );
  };
  await p.goto(liveUrl + "#demo");
  const before = await stored(p);
  assert.match(before, /SX-REALDRAFT/);

  await p.getByText("Sample data · Changes stay in this tab").waitFor();
  await p.getByText(/Receipt ID/).waitFor();
  await p.getByText("SX-SAMPLE01").first().waitFor();
  assert.equal(await p.getByRole("button", { name: "Sign out" }).count(), 0);
  await p.getByRole("button", { name: "Preview PDF" }).click();
  await p.locator("iframe").waitFor();
  await p.keyboard.press("Tab");
  await fits("student");

  await role("Juror");
  const row = p.locator("details.review-row", { hasText: "HydroSense" });
  assert.equal(await p.locator("details", { hasText: "MediCarry" }).count(), 0);
  await row.locator("summary").click();
  await Promise.all([
    p.waitForEvent("download"),
    row.getByRole("button", { name: /sample-hydrosense\.pdf/ }).click(),
  ]);
  for (const [key, value] of [["Clarity", 16], ["Originality", 21], ["Feasibility", 20], ["Impact", 25]])
    await row.getByLabel(key).fill(String(value));
  await row.getByLabel("Private notes").fill("PRIVATE juror note");
  await row.getByRole("button", { name: "Save score" }).click();
  await row.getByText("Score saved").waitFor();
  assert.equal(await row.getByRole("button", { name: /Publish/ }).count(), 0);
  await fits("juror");

  // Back and forward move between roles without losing changes.
  await p.goBack();
  await p.getByText(/Receipt ID/).waitFor();
  await p.goForward();
  await row.waitFor();

  await role("Organiser");
  await p.getByLabel("Find a team").fill("SX-SAMPLE01");
  await row.getByText("82", { exact: false }).first().waitFor();
  await row.locator("summary").click();
  await row.getByRole("button", { name: "Publish · Shortlisted" }).click();
  await row.locator(".finalist").waitFor();
  assert.equal(await p.getByText("PRIVATE juror note").count(), 0);
  await p.getByRole("tab", { name: "Rankings & Publish" }).click();
  await p.getByText(/Cutoff tie detected/).waitFor();
  await p.getByLabel("Decision for GridPulse").selectOption("Shortlisted");
  await p.getByRole("button", { name: /Publish selected batch/ }).click();
  await p.getByText(/Give a tie-break reason/).waitFor();
  await p.getByLabel("Tie-break reason for GridPulse").fill("Stronger pilot data");
  await p.getByRole("button", { name: /Publish selected batch/ }).click();
  await p.getByText(/Batch published/).waitFor();
  await fits("organiser");

  await role("Student");
  await p.getByRole("heading", { name: "Shortlisted" }).waitFor();
  assert.equal(await p.getByText("PRIVATE juror note").count(), 0);
  await p.getByRole("button", { name: "Confirm attendance in Gurgaon" }).click();
  await p.getByRole("heading", { name: "Attendance confirmed" }).waitFor();

  await role("Organiser");
  await p.getByLabel("Filter status").selectOption("Attendance confirmed");
  await p.getByText("3 of 9 entries").waitFor();
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    p.getByRole("button", { name: "Finalists CSV" }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "SAMPLE-syntaxia-finalists.csv");

  // A second tab in the same browser has its own fixtures.
  const second = await context.newPage();
  await second.goto(liveUrl + "#demo");
  await second.getByRole("heading", { name: "Submitted" }).waitFor();
  await second.close();

  await p.getByRole("button", { name: "Reset demo" }).click();
  await p.getByText("Demo reset.").waitFor();
  await role("Student");
  await p.getByRole("heading", { name: "Submitted" }).waitFor();

  assert.deepEqual(external, [], "the demo made external requests");
  assert.equal(await stored(p), before);
  assert.equal(await databases(p), 0);

  // Exit restores the real session, and the live guard still blocks a student from the desk.
  await p.getByRole("link", { name: "Exit demo" }).click();
  await p.getByRole("link", { name: "My entry" }).waitFor();
  assert.equal(await stored(p), before);
  await p.getByRole("link", { name: "Staff portal" }).click();
  await p.getByRole("heading", { name: "Access restricted" }).waitFor();
  assert.equal(await p.locator(".desk").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
}

async function links() {
  const { context, page: p, external, errors } = await open({ width: 1280, height: 900 });
  // The demo email opens the sample from both sign-in forms without requesting a code.
  for (const [route, label] of [["signin", "Team lead email"], ["admin", "Staff email"]]) {
    await p.goto(liveUrl + "#" + route);
    await p.getByLabel(label).fill(" Demo@Syntaxia.test ".trim());
    await p.getByRole("button", { name: "Send verification code" }).click();
    await p.getByText(/Receipt ID/).waitFor();
  }
  assert.deepEqual(external, [], "the demo email contacted a live service");
  await p.goto(liveUrl + "#admin");
  await p.locator(".login-form").getByRole("link", { name: "Explore demo" }).click();
  await p.getByText(/Receipt ID/).waitFor();
  await p.goto(liveUrl + "#home");
  await p.locator("footer").getByRole("link", { name: "Explore demo" }).click();
  await p.getByText(/Receipt ID/).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
}

async function unconfigured() {
  const { context, page: p, external, errors } = await open({ width: 320, height: 800 });
  await p.goto(unconfiguredUrl + "#demo/organiser");
  await p.getByText("SunLoop Energy").first().waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "320px overflow");
  await p.goto(unconfiguredUrl + "#admin");
  await p.getByText("Service unavailable").waitFor();
  assert.equal(await p.locator(".desk").count(), 0);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  await context.close();
}

try {
  const jobs = {
    desktop: walkthrough("desktop", { width: 1440, height: 900 }),
    mobile: walkthrough("mobile", { width: 390, height: 844 }),
    links: links(),
    unconfigured: unconfigured(),
  };
  const results = await Promise.allSettled(Object.values(jobs));
  Object.keys(jobs).forEach((name, i) => {
    const r = results[i];
    console.log(`${r.status === "fulfilled" ? "ok  " : "FAIL"} ${name}`, r.reason?.stack || "");
  });
  if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
  else console.log("Demo walkthrough passed with 0 external requests");
} finally {
  await browser.close();
  await Promise.all(servers.map((s) => s.close()));
}
