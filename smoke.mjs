import { chromium } from "playwright";
import assert from "node:assert/strict";
import { preview } from "vite";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(4000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept());
  const base = server.resolvedUrls.local[0];
  const click = (text) => p.getByText(text, { exact: true }).first().click();
  const fill = (s, v) => p.getByLabel(s).first().fill(v);
  await p.goto(base);
  await p.locator(".hero").waitFor();
  assert.equal(await p.getByRole("button", { name: /motion|intro/i }).count(), 0);
  await p.waitForFunction(
    () => !document.querySelector(".intro:not([hidden])"),
  );
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 900 });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: "test-results/" + width + ".jpg" });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await p.setViewportSize({ width: 390, height: 840 });
  await p.getByRole("button", { name: "Menu" }).click();
  await click("Challenge");
  await p.locator("#challenge.pinned").waitFor();
  await p.evaluate(() => scrollBy(0, innerHeight * 0.7));
  await p.locator(".stage-1").waitFor();
  assert.equal(
    await p
      .locator(".challenge-inner")
      .evaluate((el) => Math.round(el.getBoundingClientRect().top)),
    await p.locator("header").evaluate((el) => el.offsetHeight),
  );
  await p.locator(".dates button").nth(1).click();
  await p.getByText(/Industry leaders evaluate entries/).waitFor();
  await p.locator("#prizes").scrollIntoViewIfNeeded();
  await p.getByText("₹1,00,000", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Next jurors" }).click();
  await p.locator(".pager span").getByText("2 / 10").waitFor();
  await p.getByRole("button", { name: /Who can enter/ }).click();
  await p
    .getByText(/School and college students across India can enter/)
    .waitFor();
  await click("Back to top ↑");
  await p.waitForFunction(() => window.scrollY === 0);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.locator(".landing.quiet").waitFor();
  assert.equal(await p.locator("#challenge.pinned").count(), 0);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.locator(".copy a").click();
  await p.locator(".scene-register").waitFor();
  await p.locator(".entry-switch a").click();
  await p.locator(".scene-signin").waitFor();
  await fill("Team lead email", "example@example.org");
  await click("Get demo code");
  await p.locator(".scene-verify").waitFor();
  await click("Resend");
  await click("Change email");
  await p.locator(".entry-switch a").click();
  await p.locator(".scene-register").waitFor();
  await fill("Team lead email", "test@example.org");
  await click("Get demo code");
  await fill("Six-digit", "000000");
  await click("Verify & continue");
  await p.getByText(/Invalid or expired/).waitFor();
  await fill("Six-digit", await p.locator("form b").innerText());
  await click("Verify & continue");
  for (const [s, v] of [
    ["Team name", "Team One"],
    ["Team lead name", "Demo"],
    ["Institution", "Campus"],
    ["City", "Gurgaon"],
  ])
    await fill(s, v);
  await click("Continue →");
  await fill("Project title", "Greywater");
  await fill("Give a summary", "Reuse greywater ");
  await p.getByLabel("Give a summary").blur();
  assert.equal(await p.locator("textarea").count(), 1);
  const upload = (name) =>
    p.locator("[type=file]").setInputFiles({
      name,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 test"),
    });
  await upload("deck.txt");
  await p.getByText(/Choose a non-empty/).waitFor();
  await upload("deck.pdf");
  await p.getByText(/Deck ready/).waitFor();
  await click("Save draft");
  await p.getByText("Saved on this device.").waitFor();
  await p.reload();
  await p.getByRole("heading", { name: "Your team" }).waitFor();
  await click("Continue →");
  await p.getByRole("heading", { name: "Your idea" }).waitFor();
  await click("Continue →");
  await p.getByRole("heading", { name: "Review entry" }).waitFor();
  await p.getByText("Reuse greywater", { exact: true }).waitFor();
  const [saved] = await p.evaluate(() => JSON.parse(localStorage.getItem("entries")));
  assert.deepEqual([saved.problem, saved.solution], ["Reuse greywater", "Reuse greywater"]);
  const [terms] = await Promise.all([
    p.waitForEvent("popup"),
    p.getByRole("link", { name: "terms", exact: true }).click(),
  ]);
  await terms.getByRole("heading", { name: "Terms & conditions" }).waitFor();
  assert.equal(await terms.locator(".terms-copy li").count(), 4);
  await terms.getByRole("link", { name: /Contact the organisers/ }).click();
  await terms.getByRole("heading", { name: "Contact us" }).waitFor();
  await terms.close();
  await p.locator("[type=checkbox]").check();
  await click("Submit entry");
  await p.getByText("Submitted", { exact: true }).waitFor();
  await click("Admin demo");
  await click("Close submissions");
  await click("Open submissions");
  await click("Juror");
  await p.getByRole("heading", { name: "Assigned entries" }).waitFor();
  assert.equal(await p.locator(".desk-inbox, .window-controls").count(), 0);
  await p.locator("summary").click();
  await Promise.all([p.waitForEvent("download"), click("↓ deck.pdf")]);
  await fill("Private notes", "Review draft");
  await fill("Find a team", "missing-project");
  await p.getByText("No matching submissions found.").waitFor();
  await click("Clear filters");
  assert.equal(
    await p.getByLabel("Private notes").inputValue(),
    "Review draft",
  );
  for (const field of await p.locator("[type=number]").all())
    await field.fill("19");
  assert.equal(await p.getByLabel("Scorecard total").innerText(), "76 / 100");
  await click("Save score");
  await p.getByText("Score saved").waitFor();
  assert.equal(await p.locator(".decisions").count(), 0);
  await click("Organiser");
  await click("Publish · Shortlisted");
  await click("Finalists");
  await p.locator("summary .finalist").waitFor();
  await click("My entry");
  await click("Confirm attendance in Gurgaon");
  await p.getByText("Attendance confirmed", { exact: true }).waitFor();
  await click("Contact");
  await fill("Email", "test@example.org");
  await fill("Message", "Test enquiry");
  await click("Save to demo inbox");
  await p.getByText("Saved locally. No message was sent.").waitFor();
  assert.equal(await p.getByLabel("Message").inputValue(), "");
  await click("Admin demo");
  await p.getByText(/Test enquiry/).waitFor();
  // Step 8 organiser extensions: optional demo fixtures, CSV export, and management tabs
  await click("Load sample data");
  await p.getByText("SunLoop Energy").waitFor();
  await Promise.all([p.waitForEvent("download"), click("Export CSV")]);
  await p.getByRole("tab", { name: "Rankings & Publish" }).click();
  await p.getByRole("heading", { name: /Rankings & publication preview/ }).waitFor();
  await p.getByRole("tab", { name: "Finalists" }).click();
  await p.getByRole("heading", { name: /Finalist management/ }).waitFor();
  await p.getByRole("tab", { name: "Teams" }).click();
  await p.getByRole("heading", { name: /Teams & students directory/ }).waitFor();
  await p.getByRole("tab", { name: "Settings" }).click();
  await p.getByRole("heading", { name: /Competition settings/ }).waitFor();
  await p.getByRole("tab", { name: "Submissions" }).click();
  await click("Clear sample data");
  assert.deepEqual(errors, []);
  console.log("Chrome smoke test passed");
} finally {
  await browser.close();
  await server.close();
}
