import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServices, stripPrivateReviewData } from "../src/services/index.js";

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
});
