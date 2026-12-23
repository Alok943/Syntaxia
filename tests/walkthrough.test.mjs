import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stripPrivateReviewData } from "../src/services/types.js";
import {
  WALKTHROUGH_ENTRY_ID as ID,
  WALKTHROUGH_USERS,
  createWalkthrough,
} from "../src/services/walkthrough.js";

const SCORES = { Clarity: 16, Originality: 21, Feasibility: 20, Impact: 25, notes: "PRIVATE" };
const byTeam = async (s, team) => (await s.entries.listReviewEntries()).find((e) => e.team === team);

describe("Isolated interview walkthrough", () => {
  it("runs score, publish and attendance without browser storage", async () => {
    // Node has no localStorage or IndexedDB here, so any fallback to them would throw.
    const { student, juror, organiser } = createWalkthrough().services;
    assert.equal((await student.entries.getMyEntry()).id, ID);

    assert.equal((await juror.entries.saveReview(ID, SCORES)).score, 82);
    const seen = (await organiser.entries.listReviewEntries()).find((e) => e.id === ID);
    assert.equal(seen.meanScore, 82);
    assert.equal(seen.assignedCount, 1);
    assert.equal(seen.review, null);

    await organiser.entries.publishDecision(ID, "Shortlisted");
    const mine = await student.entries.getMyEntry();
    assert.equal(mine.status, "Shortlisted");
    assert.doesNotMatch(JSON.stringify(mine), /PRIVATE|reviewsByJuror|"score"|assignedJurorIds/);

    await student.entries.respondAttendance("confirm");
    const { csv, fileName } = await organiser.entries.exportCsv("finalists");
    assert.match(fileName, /^SAMPLE-/);
    assert.match(csv, /HydroSense.*Attendance confirmed/);
    assert.doesNotMatch(csv, /PRIVATE/);
  });

  it("scopes jurors to assigned entries, their own scores and their own notes", async () => {
    const { juror } = createWalkthrough().services;
    const rows = await juror.entries.listReviewEntries();
    const teams = rows.map((e) => e.team);
    assert.ok(teams.includes("HydroSense"));
    for (const hidden of ["MediCarry", "QuickQueue", "Draft Builders"]) assert.ok(!teams.includes(hidden));
    assert.doesNotMatch(JSON.stringify(rows), /Affordable bill of materials|reviewsByJuror|assignedJurorIds/);
    assert.equal(rows.find((e) => e.team === "SunLoop Energy").score, 92);
    await assert.rejects(juror.entries.saveReview("SX-SAMPLE08", SCORES), { code: "FORBIDDEN" });
    await assert.rejects(juror.decks.downloadDeck("deck-SX-SAMPLE08"), { code: "FORBIDDEN" });
    await assert.rejects(juror.entries.saveReview(ID, { ...SCORES, Clarity: 21 }), { code: "VALIDATION_ERROR" });
  });

  it("refuses staff actions to other roles, plus uploads and sign-in to all", async () => {
    const { student, juror, organiser } = createWalkthrough().services;
    for (const call of [
      () => student.entries.listReviewEntries(),
      () => student.entries.saveReview(ID, SCORES),
      () => student.enquiries.listEnquiries(),
      () => student.settings.updateSettings({ finalistCap: 9 }),
      () => student.decks.downloadDeck("deck-SX-SAMPLE02"),
      () => juror.entries.publishDecision(ID, "Shortlisted"),
      () => juror.entries.publishShortlistBatch({ idempotencyKey: "x", decisions: [] }),
      () => juror.entries.exportCsv("submissions"),
      () => juror.entries.assignJurors(ID, []),
      () => organiser.decks.uploadDeck(new File(["x"], "x.pdf")),
      () => organiser.auth.requestOtp("a@example.org"),
    ]) await assert.rejects(call, { code: "FORBIDDEN" });
  });

  it("keeps publication rules: complete reviews, tie reason, all or nothing, replay", async () => {
    const { juror, organiser } = createWalkthrough().services;
    const publish = (idempotencyKey, ...decisions) =>
      organiser.entries.publishShortlistBatch({ idempotencyKey, decisions });
    await assert.rejects(organiser.entries.publishDecision(ID, "Shortlisted"), { code: "INCOMPLETE_REVIEWS" });

    await juror.entries.saveReview(ID, SCORES);
    const ranking = await organiser.entries.getRankingPreview();
    assert.deepEqual(ranking.ranked.filter((r) => r.isCutoffTie).map((r) => r.team), ["GridPulse", "SafePath Maps"]);
    const grid = await byTeam(organiser, "GridPulse");
    const soil = await byTeam(organiser, "SoilCraft");
    const pick = { entryId: grid.id, decision: "Shortlisted" };
    await assert.rejects(publish("a", pick), /tie-break reason/);
    const reasoned = { ...pick, tieBreakReason: "Higher feasibility" };
    await assert.rejects(publish("b", reasoned, { entryId: soil.id, decision: "Not selected" }), { code: "INCOMPLETE_REVIEWS" });
    assert.equal((await byTeam(organiser, "GridPulse")).status, "Submitted");
    assert.equal((await publish("c", reasoned)).summary.shortlisted, 1);
    assert.equal((await publish("c", reasoned)).replayed, true);
    await organiser.entries.publishDecision(ID, "Shortlisted");
    const safe = await byTeam(organiser, "SafePath Maps");
    await assert.rejects(organiser.entries.publishDecision(safe.id, "Shortlisted"), { code: "CAPACITY_REACHED" });
  });

  it("gives each instance independent data and a coherent open window", async () => {
    const a = createWalkthrough().services;
    const b = createWalkthrough().services;
    await a.juror.entries.saveReview(ID, SCORES);
    assert.equal((await b.organiser.entries.listReviewEntries()).find((e) => e.id === ID).score, null);
    const s = await a.student.settings.getSettings();
    const dates = [s.opensAt, s.closesAt, s.reviewEnd, s.finaleStart, s.finaleEnd].map(Date.parse);
    assert.deepEqual(dates, [...dates].sort((x, y) => x - y));
    assert.ok(dates[0] < Date.now() && Date.now() < dates[1]);
    for (const e of await a.organiser.entries.listReviewEntries()) {
      assert.ok(Date.parse(e.submitted) > dates[0] && Date.parse(e.submitted) < Date.now());
    }
  });

  it("generates decks with a correct xref table", async () => {
    const { student } = createWalkthrough().services;
    const { fileId, file } = await student.entries.getMyEntry();
    const text = await (await student.decks.downloadDeck(fileId, file)).blob.text();
    const xref = Number(text.match(/startxref\n(\d+)/)[1]);
    assert.ok(text.startsWith("xref", xref));
    [...text.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) =>
      assert.ok(text.startsWith(`${i + 1} 0 obj`, Number(m[1]))),
    );
  });

  it("strips the juror review map from student responses", () => {
    assert.equal("reviewsByJuror" in stripPrivateReviewData({ id: "x", reviewsByJuror: {} }), false);
  });
});
