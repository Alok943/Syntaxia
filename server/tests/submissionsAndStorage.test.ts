import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { ApiError } from "../src/errors.js";
import { verifyDeckBuffer } from "../src/fileVerifier.js";
import type {
  AdminEntry,
  AuthenticatedUser,
  CompetitionSettings,
  DataGateway,
  EmailService,
  Enquiry,
  ReviewScores,
  StudentEntry,
  SubmitEntryInput,
  SubmitEntryResult,
} from "../src/types.js";
import { buildMinimalPdf, buildMinimalPptx } from "./fixtures.js";

interface NotificationJobRecord {
  eventKey: string;
  recipientEmail: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  lastError: string | null;
}

function createTransactionalHarness() {
  let currentNowMs = Date.parse("2027-01-15T12:00:00.000Z");
  let opensAtMs = Date.parse("2027-01-01T00:00:00+05:30");
  let closesAtMs = Date.parse("2027-02-28T23:59:59+05:30");
  let manualClose = false;

  let failNextSave = false;
  let emailAvailable = true;
  let emailCalls = 0;

  const users: Record<string, AuthenticatedUser> = {
    "tok-a": { id: "stu-a", email: "a@example.org", role: "student", accessToken: "tok-a" },
    "tok-b": { id: "stu-b", email: "b@example.org", role: "student", accessToken: "tok-b" },
    "tok-org": { id: "org-1", email: "org@example.org", role: "organiser", accessToken: "tok-org" },
  };

  const stagedBlobs = new Map<string, Buffer>();
  const uploadAuths = new Map<
    string,
    { ownerId: string; objectPath: string; fileName: string; mimeType: string; consumed: boolean }
  >();
  const decks = new Map<
    string,
    {
      id: string;
      ownerId: string;
      objectPath: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      verificationStatus: "verified";
      scanResult: "pending";
    }
  >();

  const entriesByOwner = new Map<
    string,
    StudentEntry & { idempotencyKey?: string; deletedCheck?: boolean }
  >();
  const notificationJobs = new Map<string, NotificationJobRecord>();
  const enquiries: Enquiry[] = [];

  const emailService: EmailService = {
    async sendNotification() {
      emailCalls += 1;
      if (!emailAvailable) {
        throw new Error("SMTP provider temporarily unavailable");
      }
      return { sent: true };
    },
  };

  const gateway: DataGateway = {
    async verifyToken(token) {
      const user = users[token];
      if (!user) throw new ApiError(401, "UNAUTHORIZED", "Invalid session");
      return user;
    },
    async getProfileSummary(user) {
      return {
        userId: user.id,
        email: user.email,
        role: user.role,
        name: user.email,
        institution: "",
        city: "",
      };
    },
    async getSettings(): Promise<CompetitionSettings> {
      return {
        id: "syntaxia-2027",
        closed: manualClose,
        finalistCap: 100,
        maxDeckBytes: 20 * 1024 * 1024,
        opensAt: new Date(opensAtMs).toISOString(),
        closesAt: new Date(closesAtMs).toISOString(),
      };
    },
    async setSubmissionsClosed(user, closed) {
      if (user.role !== "organiser") throw new ApiError(403, "FORBIDDEN", "Organiser only");
      manualClose = closed;
      return this.getSettings();
    },
    async getMyEntry(user) {
      const e = entriesByOwner.get(user.id);
      return e ? { ...e } : null;
    },
    async saveDraft(user, draft) {
      if (failNextSave) {
        failNextSave = false;
        throw new ApiError(500, "DATABASE_ERROR", "Simulated database failure");
      }
      const existing = entriesByOwner.get(user.id);
      if (existing && existing.status !== "Draft") {
        throw new ApiError(409, "ENTRY_LOCKED", "Your entry is already submitted and locked.");
      }
      if (
        existing &&
        draft.expectedVersion !== undefined &&
        existing.version !== draft.expectedVersion
      ) {
        throw new ApiError(409, "VERSION_CONFLICT", "Version mismatch");
      }
      if (!existing && draft.expectedVersion !== undefined && draft.expectedVersion > 0) {
        throw new ApiError(409, "VERSION_CONFLICT", "Version mismatch");
      }
      if (draft.fileId) {
        const deck = decks.get(draft.fileId);
        if (!deck || deck.ownerId !== user.id || deck.verificationStatus !== "verified") {
          throw new ApiError(400, "VALIDATION_ERROR", "Verified deck not found for this account.");
        }
      }
      const oldDeckId = existing?.fileId;
      const nextDeckId = draft.fileId || existing?.fileId || "";
      const deckRecord = nextDeckId ? decks.get(nextDeckId) : undefined;
      const saved: StudentEntry = {
        id: existing?.id || `SX-${randomUUID().slice(0, 8).toUpperCase()}`,
        email: user.email,
        status: "Draft",
        category: draft.category || existing?.category || "School",
        team: draft.team ?? existing?.team ?? "",
        lead: draft.lead ?? existing?.lead ?? "",
        institution: draft.institution ?? existing?.institution ?? "",
        city: draft.city ?? existing?.city ?? "",
        members: draft.members ?? existing?.members ?? "",
        title: draft.title ?? existing?.title ?? "",
        problem: draft.problem ?? existing?.problem ?? "",
        solution: draft.solution ?? existing?.solution ?? "",
        link: draft.link ?? existing?.link ?? "",
        fileId: nextDeckId,
        file: deckRecord?.fileName || existing?.file || "",
        submitted: null,
        version: (existing?.version || 0) + 1,
      };
      entriesByOwner.set(user.id, saved);
      if (oldDeckId && oldDeckId !== nextDeckId) {
        decks.delete(oldDeckId);
      }
      return { ...saved };
    },
    async submitEntry(user, draft: SubmitEntryInput): Promise<SubmitEntryResult> {
      const existing = entriesByOwner.get(user.id);
      if (existing && existing.status !== "Draft") {
        if (draft.idempotencyKey && existing.idempotencyKey === draft.idempotencyKey) {
          return {
            entry: { ...existing },
            replayed: true,
            notificationEventKey: `submission_receipt:${existing.id}`,
            recipientEmail: user.email,
          };
        }
        throw new ApiError(409, "ENTRY_LOCKED", "Entry is already submitted and locked.");
      }
      if (manualClose) {
        throw new ApiError(409, "SUBMISSIONS_CLOSED", "Submissions have closed.");
      }
      if (currentNowMs < opensAtMs) {
        throw new ApiError(409, "SUBMISSIONS_NOT_OPEN", "Submissions have not opened yet.");
      }
      if (currentNowMs > closesAtMs) {
        throw new ApiError(409, "SUBMISSIONS_CLOSED", "Submission deadline has passed.");
      }
      if (!draft.termsAccepted) {
        throw new ApiError(400, "VALIDATION_ERROR", "Terms acceptance required.");
      }
      const saved = await this.saveDraft(user, draft);
      const locked: StudentEntry & { idempotencyKey?: string } = {
        ...saved,
        status: "Submitted",
        submitted: new Date(currentNowMs).toISOString(),
        idempotencyKey: draft.idempotencyKey,
      };
      entriesByOwner.set(user.id, locked);
      const eventKey = `submission_receipt:${locked.id}`;
      if (!notificationJobs.has(eventKey)) {
        notificationJobs.set(eventKey, {
          eventKey,
          recipientEmail: user.email,
          status: "pending",
          attempts: 0,
          lastError: null,
        });
      }
      return {
        entry: { ...locked },
        replayed: false,
        notificationEventKey: eventKey,
        recipientEmail: user.email,
      };
    },
    async processNotificationJob(eventKey, svc) {
      const job = notificationJobs.get(eventKey);
      if (!job || job.status === "sent") return;
      try {
        await svc.sendNotification({
          eventKey,
          to: job.recipientEmail,
          subject: "Receipt",
          html: "<p>Receipt</p>",
          text: "Receipt",
        });
        job.status = "sent";
        job.attempts += 1;
        job.lastError = null;
      } catch (err) {
        job.status = "failed";
        job.attempts += 1;
        job.lastError = err instanceof Error ? err.message : "Failed";
      }
    },
    async confirmAttendance(user) {
      const existing = entriesByOwner.get(user.id);
      if (!existing || existing.status !== "Shortlisted") {
        throw new ApiError(409, "CONFLICT", "Not shortlisted");
      }
      existing.status = "Attendance confirmed";
      return { ...existing };
    },
    async authorizeDeckUpload(user, input) {
      const uploadId = randomUUID();
      const objectPath = `${user.id}/${uploadId}-${input.fileName}`;
      uploadAuths.set(uploadId, {
        ownerId: user.id,
        objectPath,
        fileName: input.fileName,
        mimeType: input.mimeType,
        consumed: false,
      });
      return {
        uploadId,
        objectPath,
        signedUrl: "https://storage.invalid/upload",
        token: "tok",
        expiresAt: new Date(currentNowMs + 900_000).toISOString(),
      };
    },
    async confirmDeckUpload(user, input) {
      const authz = uploadAuths.get(input.uploadId);
      if (!authz || authz.ownerId !== user.id || authz.objectPath !== input.objectPath) {
        throw new ApiError(403, "FORBIDDEN", "Upload authorisation not found.");
      }
      if (authz.consumed) {
        throw new ApiError(409, "CONFLICT", "Already used.");
      }
      const bytes = stagedBlobs.get(authz.objectPath);
      if (!bytes) {
        throw new ApiError(400, "VALIDATION_ERROR", "Uploaded file missing from storage.");
      }
      let verified;
      try {
        verified = verifyDeckBuffer(bytes, authz.fileName, authz.mimeType);
      } catch (err) {
        stagedBlobs.delete(authz.objectPath);
        authz.consumed = true;
        throw err;
      }
      authz.consumed = true;
      const fileId = randomUUID();
      const rec = {
        id: fileId,
        ownerId: user.id,
        objectPath: authz.objectPath,
        fileName: authz.fileName,
        mimeType: verified.canonicalMimeType,
        sizeBytes: verified.sizeBytes,
        verificationStatus: "verified" as const,
        scanResult: "pending" as const,
      };
      decks.set(fileId, rec);
      return {
        fileId,
        fileName: rec.fileName,
        mimeType: rec.mimeType,
        sizeBytes: rec.sizeBytes,
        verificationStatus: rec.verificationStatus,
        scanResult: rec.scanResult,
      };
    },
    async getDeckDownloadUrl(user, fileId) {
      const deck = decks.get(fileId);
      if (!deck) throw new ApiError(404, "NOT_FOUND", "Deck not found");
      if (deck.ownerId !== user.id && user.role !== "organiser") {
        throw new ApiError(403, "FORBIDDEN", "Access denied");
      }
      return { signedUrl: `https://storage.invalid/${deck.objectPath}`, fileName: deck.fileName };
    },
    async listReviewEntries(): Promise<AdminEntry[]> {
      return [];
    },
    async saveReview(_u, _id, _r: ReviewScores): Promise<AdminEntry> {
      throw new ApiError(403, "FORBIDDEN", "Unused");
    },
    async publishDecision(): Promise<AdminEntry> {
      throw new ApiError(403, "FORBIDDEN", "Unused");
    },
    async submitEnquiry(input) {
      const id = randomUUID();
      const receivedAt = new Date(currentNowMs).toISOString();
      enquiries.push({ id, email: input.email, message: input.message, createdAt: receivedAt, status: "new" });
      return { ok: true, id, receivedAt };
    },
    async listEnquiries(user) {
      if (user.role !== "organiser") throw new ApiError(403, "FORBIDDEN", "Organiser only");
      return enquiries;
    },
  };

  return {
    gateway,
    emailService,
    stagedBlobs,
    decks,
    notificationJobs,
    setClock: (iso: string) => {
      currentNowMs = Date.parse(iso);
    },
    setFailNextSave: (val: boolean) => {
      failNextSave = val;
    },
    setEmailAvailable: (val: boolean) => {
      emailAvailable = val;
    },
    getEmailCalls: () => emailCalls,
  };
}

describe("Step 7 reliable submissions, verified decks, windows, and enquiries", () => {
  let server: Server;
  let baseUrl: string;
  let harness: ReturnType<typeof createTransactionalHarness>;

  before(async () => {
    harness = createTransactionalHarness();
    const app = createApp({
      allowedOrigins: ["http://localhost:5173"],
      gateway: harness.gateway,
      emailService: harness.emailService,
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  async function req(path: string, init: RequestInit = {}, token?: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  async function uploadAndConfirm(token: string, fileName: string, mimeType: string, bytes: Buffer | null) {
    const authz = await req(
      "/api/decks/authorize-upload",
      {
        method: "POST",
        body: JSON.stringify({ fileName, mimeType, sizeBytes: bytes?.byteLength || 100 }),
      },
      token,
    );
    assert.equal(authz.status, 200);
    if (bytes !== null) {
      harness.stagedBlobs.set(authz.body.objectPath, bytes);
    }
    const confirm = await req(
      "/api/decks/confirm-upload",
      {
        method: "POST",
        body: JSON.stringify({ uploadId: authz.body.uploadId, objectPath: authz.body.objectPath }),
      },
      token,
    );
    return { authz, confirm };
  }

  it("rejects missing and spoofed objects while verifying real PDF and PPTX with pending AV scan", async () => {
    const missing = await uploadAndConfirm("tok-a", "missing.pdf", "application/pdf", null);
    assert.equal(missing.confirm.status, 400);

    const spoofed = await uploadAndConfirm(
      "tok-a",
      "spoof.pdf",
      "application/pdf",
      Buffer.from("not actually a pdf"),
    );
    assert.equal(spoofed.confirm.status, 400);
    assert.equal(harness.stagedBlobs.has(spoofed.authz.body.objectPath), false);

    const validPptx = await uploadAndConfirm(
      "tok-a",
      "pitch.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buildMinimalPptx(),
    );
    assert.equal(validPptx.confirm.status, 201);
    assert.equal(validPptx.confirm.body.verificationStatus, "verified");
    assert.equal(validPptx.confirm.body.scanResult, "pending");
  });

  it("keeps earlier draft and deck intact if replacement save fails, then succeeds on retry", async () => {
    const deck1 = await uploadAndConfirm("tok-a", "v1.pdf", "application/pdf", buildMinimalPdf("v1"));
    assert.equal(deck1.confirm.status, 201);

    const save1 = await req(
      "/api/student/entry/draft",
      {
        method: "PUT",
        body: JSON.stringify({
          expectedVersion: 0,
          team: "Solar Team",
          lead: "Asha",
          category: "School",
          institution: "Delhi Public",
          city: "Gurgaon",
          title: "Solar Filter",
          problem: "Dust on panels",
          solution: "Air brush",
          fileId: deck1.confirm.body.fileId,
        }),
      },
      "tok-a",
    );
    assert.equal(save1.status, 200);
    assert.equal(save1.body.version, 1);

    // Upload replacement deck 2, then fail the save
    const deck2 = await uploadAndConfirm("tok-a", "v2.pdf", "application/pdf", buildMinimalPdf("v2"));
    assert.equal(deck2.confirm.status, 201);

    harness.setFailNextSave(true);
    const failedSave = await req(
      "/api/student/entry/draft",
      {
        method: "PUT",
        body: JSON.stringify({
          expectedVersion: 1,
          team: "Solar Team",
          lead: "Asha",
          fileId: deck2.confirm.body.fileId,
        }),
      },
      "tok-a",
    );
    assert.equal(failedSave.status, 500);

    // Reload: earlier draft and v1 deck remain intact and downloadable
    const reloaded = await req("/api/student/entry", {}, "tok-a");
    assert.equal(reloaded.status, 200);
    assert.equal(reloaded.body.entry.fileId, deck1.confirm.body.fileId);
    assert.equal(reloaded.body.entry.version, 1);

    // Retry save with replacement deck 2 -> succeeds and advances version
    const retrySave = await req(
      "/api/student/entry/draft",
      {
        method: "PUT",
        body: JSON.stringify({
          expectedVersion: 1,
          team: "Solar Team",
          lead: "Asha",
          fileId: deck2.confirm.body.fileId,
        }),
      },
      "tok-a",
    );
    assert.equal(retrySave.status, 200);
    assert.equal(retrySave.body.fileId, deck2.confirm.body.fileId);
    assert.equal(retrySave.body.version, 2);
  });

  it("detects stale tab version conflicts (409) without overwriting newer edits", async () => {
    const tabB = await req(
      "/api/student/entry/draft",
      {
        method: "PUT",
        body: JSON.stringify({
          expectedVersion: 1, // stale! current version is 2
          team: "Stale Tab Name",
        }),
      },
      "tok-a",
    );
    assert.equal(tabB.status, 409);
    assert.equal(tabB.body.code, "VERSION_CONFLICT");

    const current = await req("/api/student/entry", {}, "tok-a");
    assert.equal(current.body.entry.team, "Solar Team");
  });

  it("enforces competition opening, closing, manual close, and idempotent submission even when email fails", async () => {
    const deckB = await uploadAndConfirm("tok-b", "b.pdf", "application/pdf", buildMinimalPdf("b"));
    assert.equal(deckB.confirm.status, 201);

    const payload = {
      expectedVersion: 0,
      idempotencyKey: "submit-key-b-1",
      team: "Aqua Team",
      lead: "Bala",
      category: "College",
      institution: "IIT",
      city: "Chennai",
      members: "Kiran, Meera",
      title: "Rain Trap",
      problem: "Urban flooding",
      solution: "Permeable blocks",
      fileId: deckB.confirm.body.fileId,
      termsAccepted: true,
      termsVersion: "2027-v1",
      guardianConsent: true,
    };

    // Before opening
    harness.setClock("2026-12-31T18:00:00Z");
    const beforeOpen = await req(
      "/api/student/entry/submit",
      { method: "POST", body: JSON.stringify(payload) },
      "tok-b",
    );
    assert.equal(beforeOpen.status, 409);
    assert.equal(beforeOpen.body.code, "SUBMISSIONS_NOT_OPEN");

    // After closing (1 second after closes_at)
    harness.setClock("2027-02-28T23:59:59+05:30");
    // Exact closing boundary should be allowed when open, 1s after closes_at must fail
    harness.setClock("2027-03-01T00:00:00+05:30");
    const afterClose = await req(
      "/api/student/entry/submit",
      { method: "POST", body: JSON.stringify(payload) },
      "tok-b",
    );
    assert.equal(afterClose.status, 409);
    assert.equal(afterClose.body.code, "SUBMISSIONS_CLOSED");

    // Manual closure while inside open window
    harness.setClock("2027-02-28T23:59:59+05:30");
    await req("/api/settings", { method: "PATCH", body: JSON.stringify({ closed: true }) }, "tok-org");
    const manualClosed = await req(
      "/api/student/entry/submit",
      { method: "POST", body: JSON.stringify(payload) },
      "tok-b",
    );
    assert.equal(manualClosed.status, 409);
    assert.equal(manualClosed.body.code, "SUBMISSIONS_CLOSED");

    // Reopen at exact closing boundary and simulate email outage
    await req("/api/settings", { method: "PATCH", body: JSON.stringify({ closed: false }) }, "tok-org");
    harness.setEmailAvailable(false);

    const firstSubmit = await req(
      "/api/student/entry/submit",
      { method: "POST", body: JSON.stringify(payload) },
      "tok-b",
    );
    assert.equal(firstSubmit.status, 200);
    assert.equal(firstSubmit.body.status, "Submitted");
    const receiptId = firstSubmit.body.id;

    // Replay with the same idempotencyKey returns original receipt and does not duplicate jobs
    const replaySubmit = await req(
      "/api/student/entry/submit",
      { method: "POST", body: JSON.stringify(payload) },
      "tok-b",
    );
    assert.equal(replaySubmit.status, 200);
    assert.equal(replaySubmit.body.id, receiptId);
    assert.equal(replaySubmit.body.submitted, firstSubmit.body.submitted);
    assert.equal(harness.notificationJobs.size, 1);

    const job = Array.from(harness.notificationJobs.values())[0];
    assert.equal(job.status, "failed");
    assert.equal(job.attempts, 1);

    // Different idempotency key from stale tab gets 409 ENTRY_LOCKED
    const secondTabSubmit = await req(
      "/api/student/entry/submit",
      { method: "POST", body: JSON.stringify({ ...payload, idempotencyKey: "other-tab-key" }) },
      "tok-b",
    );
    assert.equal(secondTabSubmit.status, 409);
    assert.equal(secondTabSubmit.body.code, "ENTRY_LOCKED");
  });

  it("submits anonymous enquiries without reading inbox rows and keeps inbox organiser-only", async () => {
    const res = await req("/api/enquiries", {
      method: "POST",
      body: JSON.stringify({ email: "public@example.org", message: "Can teams have 4 members?" }),
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.ok, true);
    assert.equal("message" in res.body, false);

    const studentInbox = await req("/api/enquiries", {}, "tok-a");
    assert.equal(studentInbox.status, 403);

    const orgInbox = await req("/api/enquiries", {}, "tok-org");
    assert.equal(orgInbox.status, 200);
    assert.equal(orgInbox.body.length, 1);
  });
});
