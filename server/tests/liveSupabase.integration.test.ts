import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { SupabaseDataGateway } from "../src/supabaseGateway.js";
import { buildMinimalPdf } from "./fixtures.js";

// Point only at a disposable local Supabase stack with the repository migrations applied.
// Use the CLI's local URL, anon and service_role keys in process.env, never server/.env.
it(
  "checks private storage, draft conflicts and atomic submission against local Supabase",
  { skip: process.env.RUN_LIVE_DB_TESTS !== "1", timeout: 90000 },
  async (t) => {
    const url = process.env.SUPABASE_URL!,
      pubKey = process.env.SUPABASE_PUBLISHABLE_KEY!,
      key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    assert.match(
      url,
      /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/,
      "Use a local Supabase URL",
    );
    assert.ok(pubKey && key);
    const auth = { persistSession: false, autoRefreshToken: false };
    const admin = createClient(url, key, { auth }),
      anon = createClient(url, pubKey, { auth });
    const competitionId = "integration-" + randomUUID();
    const gateway = new SupabaseDataGateway({
      competitionId,
      supabaseUrl: url,
      supabasePublishableKey: pubKey,
      supabaseServiceRoleKey: key,
      port: 4000,
      allowedOrigins: [],
      resendApiKey: "",
      emailFrom: "",
    });
    const users: { id: string; email: string }[] = [],
      paths: string[] = [];
    const enquiryId = randomUUID();
    const ok = (response: { error: unknown }) =>
      assert.equal(response.error, null);
    t.after(async () => {
      if (paths.length) ok(await admin.storage.from("decks").remove(paths));
      ok(await admin.from("enquiries").delete().eq("id", enquiryId));
      for (const { id, email } of users) {
        ok(
          await admin
            .from("notification_jobs")
            .delete()
            .eq("recipient_email", email),
        );
        ok(await admin.auth.admin.deleteUser(id));
      }
      ok(await admin.from("competitions").delete().eq("id", competitionId));
    });
    ok(
      await admin.from("competitions").insert({
        id: competitionId,
        opens_at: new Date(Date.now() - 60000).toISOString(),
        closes_at: new Date(Date.now() + 3600000).toISOString(),
      }),
    );
    async function account() {
      const email = randomUUID() + "@example.org",
        password = randomUUID() + "!aZ3";
      const created = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      ok(created);
      users.push({ id: created.data.user!.id, email });
      const client = createClient(url, pubKey, { auth });
      const login = await client.auth.signInWithPassword({ email, password });
      ok(login);
      const user = await gateway.verifyToken(login.data.session!.access_token);
      return { client, user };
    }
    const a = await account(),
      b = await account();
    ok(
      await anon
        .from("enquiries")
        .insert({ id: enquiryId, email: "anon@example.org", message: "test" }),
    );
    assert.ok((await anon.from("enquiries").select("*")).error);
    const bytes = buildMinimalPdf("live");
    const upload = await gateway.authorizeDeckUpload(a.user, {
      fileName: "demo.pdf",
      mimeType: "application/pdf",
      sizeBytes: bytes.length,
    });
    paths.push(upload.objectPath);
    assert.equal(
      (
        await a.client.from("decks").insert({
          owner_id: a.user.id,
          object_path: upload.objectPath,
          file_name: "demo.pdf",
          mime_type: "application/pdf",
          size_bytes: bytes.length,
        })
      ).error?.code,
      "42501",
    );
    ok(
      await a.client.storage
        .from("decks")
        .uploadToSignedUrl(upload.objectPath, upload.token, bytes, {
          contentType: "application/pdf",
        }),
    );
    ok(await a.client.storage.from("decks").download(upload.objectPath));
    assert.ok(
      (await b.client.storage.from("decks").download(upload.objectPath)).error,
    );
    const confirmations = await Promise.allSettled([
      gateway.confirmDeckUpload(a.user, upload),
      gateway.confirmDeckUpload(a.user, upload),
    ]);
    const success = confirmations.find((r) => r.status === "fulfilled");
    const failure = confirmations.find((r) => r.status === "rejected");
    assert.ok(success && failure);
    assert.equal(failure.reason.code, "CONFLICT");
    const deck = success.value;
    assert.equal(deck.verificationStatus, "verified");
    assert.equal(deck.scanResult, "pending");
    const draft = {
      expectedVersion: 0,
      team: "Makers",
      lead: "Lead",
      category: "School" as const,
      institution: "School",
      city: "Gurgaon",
      title: "Reuse",
      problem: "Waste",
      solution: "Repair",
      fileId: deck.fileId,
    };
    await assert.rejects(gateway.saveDraft(b.user, draft), /deck/i);
    const saved = await gateway.saveDraft(a.user, draft);
    assert.equal(saved.version, 1);
    assert.equal(await gateway.getMyEntry(b.user), null);
    await assert.rejects(
      gateway.saveDraft(a.user, draft),
      /version|session|conflict/i,
    );
    const request = {
      ...draft,
      expectedVersion: saved.version,
      idempotencyKey: randomUUID(),
      termsAccepted: true,
      termsVersion: "2027-v1",
      guardianConsent: true,
    };
    await assert.rejects(
      gateway.submitEntry(a.user, { ...request, termsAccepted: false }),
      /terms/i,
    );
    await assert.rejects(
      gateway.submitEntry(a.user, { ...request, guardianConsent: false }),
      /guardian/i,
    );
    await assert.rejects(
      gateway.saveDraft(a.user, { ...draft, expectedVersion: undefined }),
      /version|conflict/i,
    );
    const setWindow = async (changes: Record<string, unknown>) => {
      ok(
        await admin
          .from("competitions")
          .update(changes)
          .eq("id", competitionId),
      );
    };
    await setWindow({ manual_close: true });
    await assert.rejects(gateway.submitEntry(a.user, request), /closed/i);
    await setWindow({
      manual_close: false,
      opens_at: new Date(Date.now() + 60000).toISOString(),
    });
    await assert.rejects(gateway.submitEntry(a.user, request), /not opened/i);
    await setWindow({
      opens_at: new Date(Date.now() - 120000).toISOString(),
      closes_at: new Date(Date.now() - 60000).toISOString(),
    });
    await assert.rejects(gateway.submitEntry(a.user, request), /deadline/i);
    await setWindow({ closes_at: new Date(Date.now() + 60000).toISOString() });
    const results = await Promise.all([
      gateway.submitEntry(a.user, request),
      gateway.submitEntry(a.user, request),
    ]);
    assert.deepEqual(results.map((r) => r.replayed).sort(), [false, true]);
    assert.equal(results[0].entry.id, results[1].entry.id);
    assert.equal(results[0].entry.status, "Submitted");
    const jobs = await admin
      .from("notification_jobs")
      .select("id")
      .eq("recipient_email", a.user.email);
    ok(jobs);
    assert.equal(jobs.data?.length, 1);
    await a.client.storage.from("decks").remove(paths);
    ok(await admin.storage.from("decks").download(upload.objectPath));
  },
);
