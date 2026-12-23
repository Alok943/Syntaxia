import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCsv, escapeCsvCell } from "../src/csv.js";
import { computeEffectiveWindowStatus, evaluateEntryReviews, rankEntries } from "../src/ranking.js";
import type { AdminEntry } from "../src/types.js";

describe("CSV export safety and RFC 4180 escaping", () => {
  it("neutralises formula injection including leading whitespace", () => {
    assert.equal(escapeCsvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell("  =cmd|' /C calc'!A0"), "'  =cmd|' /C calc'!A0");
    assert.equal(escapeCsvCell("+1234"), "'+1234");
    assert.equal(escapeCsvCell(" -danger"), "' -danger");
    assert.equal(escapeCsvCell("\t@macro"), "'\t@macro");
  });

  it("escapes quotes, commas, line breaks, and preserves Unicode", () => {
    const csv = buildCsv(
      ["Team", "Notes"],
      [['Solar "Alpha", India', "Line 1\nLine 2 · ₹1,00,000 · তমালকৃষ্ণ"]],
    );
    assert.equal(csv.startsWith("\uFEFF"), true);
    assert.match(csv, /"Solar ""Alpha"", India"/);
    assert.match(csv, /"Line 1\nLine 2 · ₹1,00,000 · তমালকৃষ্ণ"/);
  });
});

describe("Evaluation privacy and full-precision ranking", () => {
  it("never falls back to another juror's review when viewer has not scored", () => {
    const evalJuror2 = evaluateEntryReviews(
      ["j1", "j2"],
      [
        {
          jurorId: "j1",
          clarity: 19,
          originality: 23,
          feasibility: 22,
          impact: 28,
          totalScore: 92,
          notes: "Strictly private j1 remark",
        },
      ],
      "j2",
      false,
    );
    assert.equal(evalJuror2.myReview, null);
    assert.equal(evalJuror2.allReviews, undefined);
    assert.equal(evalJuror2.incomplete, true);
    assert.equal(evalJuror2.eligibleForRanking, false);
    assert.equal(evalJuror2.meanScore, 92);

    const evalOrg = evaluateEntryReviews(
      ["j1", "j2"],
      [
        { jurorId: "j1", clarity: 19, originality: 23, feasibility: 22, impact: 28, totalScore: 92, notes: "A" },
        { jurorId: "j2", clarity: 17, originality: 21, feasibility: 20, impact: 25, totalScore: 83, notes: "B" },
      ],
      "org-1",
      true,
    );
    assert.equal(evalOrg.myReview, null); // organiser hasn't scored; must NOT show j1/j2 scores!
    assert.equal(evalOrg.incomplete, false);
    assert.equal(evalOrg.eligibleForRanking, true);
    assert.equal(evalOrg.meanScore, 87.5);
  });

  it("ranks by full precision mean and flags cutoff ties accurately", () => {
    const base: Omit<AdminEntry, "id" | "team" | "meanScore" | "eligibleForRanking"> = {
      email: "",
      status: "Submitted",
      category: "College",
      lead: "",
      institution: "Inst",
      city: "City",
      members: "",
      title: "Title",
      problem: "P",
      solution: "S",
      link: "",
      fileId: "f",
      file: "f.pdf",
      submitted: "2027-01-10T00:00:00Z",
      assignedCount: 3,
      reviewsCount: 3,
    };

    const ranked = rankEntries(
      [
        { ...base, id: "SX-1", team: "High", meanScore: 256 / 3, eligibleForRanking: true }, // 85.3333...
        { ...base, id: "SX-2", team: "TieA", meanScore: 80, eligibleForRanking: true },
        { ...base, id: "SX-3", team: "TieB", meanScore: 80, eligibleForRanking: true },
        { ...base, id: "SX-4", team: "Excluded", meanScore: 99, eligibleForRanking: false },
      ],
      2, // cap sits right between TieA (rank 2) and TieB (rank 2)!
    );

    assert.equal(ranked.length, 3);
    assert.equal(ranked[0].team, "High");
    assert.equal(ranked[0].rank, 1);
    assert.equal(ranked[0].isCutoffTie, false);
    assert.equal(ranked[1].rank, 2);
    assert.equal(ranked[2].rank, 2);
    assert.equal(ranked[1].isCutoffTie, true);
    assert.equal(ranked[2].isCutoffTie, true);
  });

  it("computes effective window status respecting manual close and IST dates", () => {
    assert.equal(
      computeEffectiveWindowStatus(
        { closed: true, opensAt: "2027-01-01T00:00:00Z", closesAt: "2027-02-01T00:00:00Z" },
        Date.parse("2027-01-10T00:00:00Z"),
      ),
      "closed",
    );
    assert.equal(
      computeEffectiveWindowStatus(
        { closed: false, opensAt: "2027-01-01T00:00:00Z", closesAt: "2027-02-01T00:00:00Z" },
        Date.parse("2026-12-31T23:59:59Z"),
      ),
      "not_open",
    );
    assert.equal(
      computeEffectiveWindowStatus(
        { closed: false, opensAt: "2027-01-01T00:00:00Z", closesAt: "2027-02-01T00:00:00Z" },
        Date.parse("2027-01-15T00:00:00Z"),
      ),
      "open",
    );
    assert.equal(
      computeEffectiveWindowStatus(
        { closed: false, opensAt: "2027-01-01T00:00:00Z", closesAt: "2027-02-01T00:00:00Z" },
        Date.parse("2027-02-01T00:00:01Z"),
      ),
      "closed",
    );
  });
});
