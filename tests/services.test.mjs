import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDemoServices } from "../src/services/demoAdapter.js";
import {
  createServices,
  formatSubmittedIST,
  projectSummary,
  stripPrivateReviewData,
} from "../src/services/index.js";

describe("Frontend service factory and security boundaries", () => {
  it("uses demo mode only when demo is not disabled and live config is absent", () => {
    const s = createServices({});
    assert.equal(s.mode, "demo");
    assert.equal(s.configError, null);
  });

  it("fails closed when demo is disabled or live mode is missing configuration", async () => {
    for (const env of [
      { VITE_DISABLE_DEMO: "true" },
      { VITE_APP_MODE: "live" },
      { VITE_APP_MODE: "production" },
      { VITE_SUPABASE_URL: "https://example.supabase.co" },
      {
        VITE_SUPABASE_URL: "https://example.supabase.co",
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      },
    ]) {
      const s = createServices(env);
      assert.equal(s.mode, "unconfigured");
      assert.ok(s.configError);
      await assert.rejects(() => s.entries.getMyEntry(), /Backend configuration is missing/);
    }
  });

  it("creates live adapter when all public live settings are present", () => {
    const s = createServices({
      VITE_APP_MODE: "live",
      VITE_DISABLE_DEMO: "true",
      VITE_SUPABASE_URL: "https://example.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      VITE_API_BASE_URL: "https://syntaxia-api.onrender.com",
    });
    assert.equal(s.mode, "live");
    assert.equal(s.configError, null);
  });

  it("shows one summary and joins older two-part answers", () => {
    assert.equal(projectSummary({}), "");
    assert.equal(projectSummary({ problem: "Same", solution: "Same" }), "Same");
    assert.equal(projectSummary({ problem: "Why", solution: "How" }), "Why\n\nHow");
  });

  it("strips private review fields from student entry responses", () => {
    const stripped = stripPrivateReviewData({
      id: "SX-12345678",
      email: "team@example.org",
      status: "Submitted",
      category: "School",
      review: { Clarity: 20, Originality: 25, Feasibility: 25, Impact: 30, notes: "Internal" },
      score: 100,
    });
    assert.equal("review" in stripped, false);
    assert.equal("score" in stripped, false);
    assert.equal(stripped.id, "SX-12345678");
  });

  it("formats submission timestamps in IST (Asia/Kolkata)", () => {
    const ist = formatSubmittedIST("2027-01-15T12:00:00.000Z");
    assert.match(ist, /15 Jan 2027/);
    assert.match(ist, /5:30\s*pm\s+IST/i);
    assert.equal(formatSubmittedIST(null), "");
  });

  it("supports optimistic version conflict detection and idempotent submission in demo adapter", async () => {
    const store = new Map();
    const prevStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      get length() {
        return store.size;
      },
    };
    try {
      const demo = createDemoServices();
      const otp = await demo.auth.requestOtp("demo@example.org");
      await demo.auth.verifyOtp("demo@example.org", otp.demoPin);

      const d1 = await demo.entries.saveDraft({
        team: "T1",
        expectedVersion: 0,
      });
      assert.equal(d1.version, 1);

      await assert.rejects(
        () => demo.entries.saveDraft({ team: "Stale", expectedVersion: 0 }),
        (err) => err.code === "VERSION_CONFLICT",
      );

      const s1 = await demo.entries.submitEntry({
        ...d1,
        expectedVersion: 1,
        idempotencyKey: "key-1",
        fileId: "f1",
        file: "deck.pdf",
      });
      const s2 = await demo.entries.submitEntry({
        ...d1,
        expectedVersion: 1,
        idempotencyKey: "key-1",
        fileId: "f1",
        file: "deck.pdf",
      });
      assert.equal(s1.id, s2.id);
      assert.equal(s1.submitted, s2.submitted);

      const ack = await demo.enquiries.submitEnquiry({
        email: "demo@example.org",
        message: "Hello",
      });
      assert.equal(ack.ok, true);
      assert.equal("message" in ack, false);
    } finally {
      globalThis.localStorage = prevStorage;
    }
  });
});


describe("Step 8 frontend CSV and IST helpers", () => {
  it("neutralises formulas in client CSV export helper", async () => {
    const { buildCsv } = await import("../src/services/csv.js");
    const csv = buildCsv(["Team"], [["  =1+1"], ['Alpha, "Beta"']]);
    assert.match(csv, /'  =1\+1/);
    assert.match(csv, /"Alpha, ""Beta"""/);
  });

  it("round-trips IST datetime inputs", async () => {
    const { isoToIstInput, istInputToIso } = await import("../src/services/index.js");
    const input = isoToIstInput("2027-01-15T12:00:00.000Z");
    assert.equal(input, "2027-01-15T17:30");
    assert.equal(istInputToIso(input), "2027-01-15T12:00:00.000Z");
  });
});
