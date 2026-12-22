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
  await p.locator(".copy a").click();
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
  await fill("What problem", "Water waste");
  await fill("How does", "Reuse");
  const upload = (name) =>
    p
      .locator("[type=file]")
      .setInputFiles({
        name,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 test"),
      });
  await upload("deck.txt");
  await p.getByText(/Choose a non-empty/).waitFor();
  await upload("deck.pdf");
  await p.getByText(/Deck ready/).waitFor();
  await click("Save draft");
  await p.reload();
  await click("Continue →");
  await click("Continue →");
  await p.locator("[type=checkbox]").check();
  await click("Submit entry");
  await p.getByText("Submitted", { exact: true }).waitFor();
  await click("Admin demo");
  await p.locator("summary").click();
  await Promise.all([p.waitForEvent("download"), click("↓ deck.pdf")]);
  for (const field of await p.locator("[type=number]").all())
    await field.fill("19");
  await click("Save score");
  await click("Publish · Shortlisted");
  await click("My entry");
  await click("Confirm attendance in Gurgaon");
  await p.getByText("Attendance confirmed", { exact: true }).waitFor();
  await click("Contact");
  await fill("Email", "test@example.org");
  await fill("Message", "Test enquiry");
  await click("Save to demo inbox");
  await click("Admin demo");
  await p.getByText(/Test enquiry/).waitFor();
  assert.deepEqual(errors, []);
  console.log("Chrome smoke test passed");
} finally {
  await browser.close();
  await server.close();
}
