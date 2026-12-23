import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { ApiError } from "../src/errors.js";
import type {
  AdminEntry,
  AuthenticatedUser,
  CompetitionSettings,
  DataGateway,
  Enquiry,
  ReviewScores,
  StudentEntry,
} from "../src/types.js";

function createInMemoryGateway(): DataGateway {
  const users: Record<string, AuthenticatedUser> = {
    "token-student-a": {
      id: "user-student-a",
      email: "student-a@example.org",
      role: "student",
      accessToken: "token-student-a",
    },
    "token-student-b": {
      id: "user-student-b",
      email: "student-b@example.org",
      role: "student",
      accessToken: "token-student-b",
    },
    "token-juror-assigned": {
      id: "user-juror-assigned",
      email: "juror-assigned@example.org",
      role: "juror",
      accessToken: "token-juror-assigned",
    },
    "token-juror-unassigned": {
      id: "user-juror-unassigned",
      email: "juror-unassigned@example.org",
      role: "juror",
      accessToken: "token-juror-unassigned",
    },
    "token-organiser": {
      id: "user-organiser",
      email: "organiser@example.org",
      role: "organiser",
      accessToken: "token-organiser",
    },
  };

  let closed = false;
  const entryA: AdminEntry = {
    id: "SX-TEST0001",
    email: "student-a@example.org",
    status: "Submitted",
    category: "College",
    team: "Team Alpha",
    lead: "Student A",
    institution: "NIT",
    city: "Delhi",
    members: "",
    title: "Solar Desalination",
    problem: "Clean drinking water",
    solution: "Passive solar still",
    link: "",
    fileId: "deck-a-1",
    file: "alpha.pdf",
    submitted: "2027-01-10T10:00:00.000Z",
    version: 2,
    review: { Clarity: 18, Originality: 22, Feasibility: 20, Impact: 27, notes: "Private juror note" },
    score: 87,
  };

  const entriesByOwner = new Map<string, AdminEntry>([["user-student-a", entryA]]);
  const deckOwners = new Map<string, string>([["deck-a-1", "user-student-a"]]);
  const assignments = new Map<string, Set<string>>([
    ["SX-TEST0001", new Set(["user-juror-assigned"])],
  ]);
  const enquiries: Enquiry[] = [
    {
      id: "enq-1",
      email: "parent@example.org",
      message: "Question about age limit",
      createdAt: "2027-01-05T10:00:00.000Z",
      status: "new",
    },
  ];

  function toStudentSafe(entry: AdminEntry): StudentEntry {
    const { review: _r, score: _s, ...safe } = entry;
    return safe;
  }

  return {
    async verifyToken(accessToken) {
      const found = users[accessToken];
      if (!found) throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired session.");
      return found;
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
        closed,
        finalistCap: 100,
        maxDeckBytes: 20 * 1024 * 1024,
      };
    },
    async setSubmissionsClosed(user, nextClosed) {
      if (user.role !== "organiser") {
        throw new ApiError(403, "FORBIDDEN", "Only organisers can update submission status.");
      }
      closed = nextClosed;
      return this.getSettings();
    },
    async getMyEntry(user) {
      const entry = entriesByOwner.get(user.id);
      return entry ? toStudentSafe(entry) : null;
    },
    async saveDraft(user, draft) {
      const existing = entriesByOwner.get(user.id);
      if (existing && existing.status !== "Draft") {
        throw new ApiError(409, "ENTRY_LOCKED", "Your entry is already submitted and locked.");
      }
      const next: AdminEntry = {
        ...(existing || {
          id: "SX-NEW00001",
          email: user.email,
          status: "Draft",
          category: "School",
          team: "",
          lead: "",
          institution: "",
          city: "",
          members: "",
          title: "",
          problem: "",
          solution: "",
          link: "",
          fileId: "",
          file: "",
          submitted: null,
          version: 0,
        }),
        ...draft,
        email: user.email,
        status: "Draft",
        version: (existing?.version || 0) + 1,
      };
      entriesByOwner.set(user.id, next);
      return toStudentSafe(next);
    },
    async submitEntry(user, draft) {
      if (closed) throw new ApiError(409, "SUBMISSIONS_CLOSED", "Submissions have closed.");
      const saved = await this.saveDraft(user, draft);
      const full = entriesByOwner.get(user.id)!;
      full.status = "Submitted";
      full.submitted = new Date().toISOString();
      return {
        entry: { ...saved, status: "Submitted", submitted: full.submitted },
        replayed: false,
      };
    },
    async confirmAttendance(user) {
      const existing = entriesByOwner.get(user.id);
      if (!existing || existing.status !== "Shortlisted") {
        throw new ApiError(409, "CONFLICT", "Only shortlisted entries can confirm attendance.");
      }
      existing.status = "Attendance confirmed";
      return toStudentSafe(existing);
    },
    async authorizeDeckUpload(user, input) {
      return {
        uploadId: "00000000-0000-4000-8000-000000000001",
        objectPath: `${user.id}/staging-${input.fileName}`,
        signedUrl: "https://example.invalid/upload",
        token: "signed-token",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      };
    },
    async confirmDeckUpload(user, input) {
      const fileId = `deck-${user.id}`;
      deckOwners.set(fileId, user.id);
      return {
        fileId,
        fileName: input.objectPath.split("/").pop() || "deck.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        verificationStatus: "verified",
        scanResult: "pending",
      };
    },
    async getDeckDownloadUrl(user, fileId) {
      const ownerId = deckOwners.get(fileId);
      if (!ownerId) throw new ApiError(404, "NOT_FOUND", "Deck not found.");
      const assigned =
        user.role === "juror" &&
        Array.from(entriesByOwner.values()).some(
          (e) => e.fileId === fileId && assignments.get(e.id)?.has(user.id),
        );
      if (ownerId !== user.id && user.role !== "organiser" && !assigned) {
        throw new ApiError(403, "FORBIDDEN", "Deck access denied.");
      }
      return { signedUrl: `https://example.invalid/download/${fileId}`, fileName: "alpha.pdf" };
    },
    async listReviewEntries(user) {
      if (user.role !== "juror" && user.role !== "organiser") {
        throw new ApiError(403, "FORBIDDEN", "Staff permissions required.");
      }
      const all = Array.from(entriesByOwner.values()).filter((e) => e.status !== "Draft");
      if (user.role === "organiser") return all;
      return all.filter((e) => assignments.get(e.id)?.has(user.id));
    },
    async saveReview(user, entryId, review: ReviewScores) {
      const target = Array.from(entriesByOwner.values()).find((e) => e.id === entryId);
      if (!target) throw new ApiError(404, "NOT_FOUND", "Entry not found.");
      if (user.role === "juror" && !assignments.get(entryId)?.has(user.id)) {
        throw new ApiError(403, "FORBIDDEN", "You are not assigned to this entry.");
      }
      if (user.role !== "juror" && user.role !== "organiser") {
        throw new ApiError(403, "FORBIDDEN", "Staff permissions required.");
      }
      target.review = review;
      target.score = review.Clarity + review.Originality + review.Feasibility + review.Impact;
      return target;
    },
    async publishDecision(user, entryId, decision) {
      if (user.role !== "organiser") {
        throw new ApiError(403, "FORBIDDEN", "Only organisers can publish decisions.");
      }
      const target = Array.from(entriesByOwner.values()).find((e) => e.id === entryId);
      if (!target) throw new ApiError(404, "NOT_FOUND", "Entry not found.");
      target.status = decision;
      return target;
    },
    async submitEnquiry(input) {
      const id = `enq-${enquiries.length + 1}`;
      const receivedAt = new Date().toISOString();
      enquiries.push({
        id,
        email: input.email,
        message: input.message,
        createdAt: receivedAt,
        status: "new",
      });
      return { ok: true, id, receivedAt };
    },
    async listEnquiries(user) {
      if (user.role !== "organiser") {
        throw new ApiError(403, "FORBIDDEN", "Only organisers can view enquiries.");
      }
      return enquiries;
    },
  };
}

describe("Authentication and role-based permissions", () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    const app = createApp({
      allowedOrigins: ["https://syntaxia.vercel.app", "http://localhost:5173"],
      gateway: createInMemoryGateway(),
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

  async function request(path: string, init: RequestInit = {}, token?: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  it("exposes /health publicly and rejects unauthenticated /me with 401", async () => {
    const health = await request("/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);

    const noAuth = await request("/me");
    assert.equal(noAuth.status, 401);

    const badAuth = await request("/me", {}, "invalid-token");
    assert.equal(badAuth.status, 401);
  });

  it("resolves trusted roles from /me and ignores role escalation attempts", async () => {
    const meStudent = await request("/me", {}, "token-student-a");
    assert.equal(meStudent.status, 200);
    assert.equal(meStudent.body.role, "student");

    const meJuror = await request("/me", {}, "token-juror-assigned");
    assert.equal(meJuror.status, 200);
    assert.equal(meJuror.body.role, "juror");

    const meOrganiser = await request("/me", {}, "token-organiser");
    assert.equal(meOrganiser.status, 200);
    assert.equal(meOrganiser.body.role, "organiser");

    const draftRes = await request(
      "/api/student/entry/draft",
      {
        method: "PUT",
        body: JSON.stringify({ team: "Team B", role: "organiser", expectedVersion: 0 }),
      },
      "token-student-b",
    );
    assert.equal(draftRes.status, 200);
    const stillStudent = await request("/me", {}, "token-student-b");
    assert.equal(stillStudent.body.role, "student");
    const reviewAttempt = await request("/api/review/entries", {}, "token-student-b");
    assert.equal(reviewAttempt.status, 403);
  });

  it("keeps private review data out of student responses and isolates accounts", async () => {
    const studentARes = await request("/api/student/entry", {}, "token-student-a");
    assert.equal(studentARes.status, 200);
    assert.equal(studentARes.body.entry.id, "SX-TEST0001");
    assert.equal("review" in studentARes.body.entry, false);
    assert.equal("score" in studentARes.body.entry, false);

    const studentBEntry = await request("/api/student/entry", {}, "token-student-b");
    assert.equal(studentBEntry.status, 200);
    assert.notEqual(studentBEntry.body.entry?.id, "SX-TEST0001");

    const studentBDeck = await request("/api/decks/deck-a-1/download-url", {}, "token-student-b");
    assert.equal(studentBDeck.status, 403);
  });

  it("blocks students from all staff, review, settings, and enquiry endpoints (403)", async () => {
    for (const [path, method, payload] of [
      ["/api/review/entries", "GET", undefined],
      [
        "/api/review/entries/SX-TEST0001/score",
        "PUT",
        { Clarity: 15, Originality: 20, Feasibility: 20, Impact: 25 },
      ],
      ["/api/review/entries/SX-TEST0001/decision", "POST", { decision: "Shortlisted" }],
      ["/api/settings", "PATCH", { closed: true }],
      ["/api/enquiries", "GET", undefined],
    ] as const) {
      const res = await request(
        path,
        { method, body: payload ? JSON.stringify(payload) : undefined },
        "token-student-a",
      );
      assert.equal(res.status, 403, `Expected 403 for student on ${method} ${path}`);
    }
  });

  it("scopes juror access strictly to assigned entries and blocks organiser actions", async () => {
    const unassignedList = await request("/api/review/entries", {}, "token-juror-unassigned");
    assert.equal(unassignedList.status, 200);
    assert.equal(unassignedList.body.length, 0);

    const unassignedScore = await request(
      "/api/review/entries/SX-TEST0001/score",
      {
        method: "PUT",
        body: JSON.stringify({ Clarity: 10, Originality: 10, Feasibility: 10, Impact: 10 }),
      },
      "token-juror-unassigned",
    );
    assert.equal(unassignedScore.status, 403);

    const unassignedDeck = await request(
      "/api/decks/deck-a-1/download-url",
      {},
      "token-juror-unassigned",
    );
    assert.equal(unassignedDeck.status, 403);

    const assignedList = await request("/api/review/entries", {}, "token-juror-assigned");
    assert.equal(assignedList.status, 200);
    assert.equal(assignedList.body.length, 1);

    const assignedDeck = await request(
      "/api/decks/deck-a-1/download-url",
      {},
      "token-juror-assigned",
    );
    assert.equal(assignedDeck.status, 200);

    const assignedScore = await request(
      "/api/review/entries/SX-TEST0001/score",
      {
        method: "PUT",
        body: JSON.stringify({
          Clarity: 19,
          Originality: 23,
          Feasibility: 22,
          Impact: 28,
          notes: "Solid prototype",
        }),
      },
      "token-juror-assigned",
    );
    assert.equal(assignedScore.status, 200);
    assert.equal(assignedScore.body.score, 92);

    const jurorPublish = await request(
      "/api/review/entries/SX-TEST0001/decision",
      { method: "POST", body: JSON.stringify({ decision: "Shortlisted" }) },
      "token-juror-assigned",
    );
    assert.equal(jurorPublish.status, 403);

    const jurorSettings = await request(
      "/api/settings",
      { method: "PATCH", body: JSON.stringify({ closed: true }) },
      "token-juror-assigned",
    );
    assert.equal(jurorSettings.status, 403);

    const jurorEnquiries = await request("/api/enquiries", {}, "token-juror-assigned");
    assert.equal(jurorEnquiries.status, 403);
  });

  it("allows organisers to manage submissions, publish decisions, and read enquiries", async () => {
    const toggle = await request(
      "/api/settings",
      { method: "PATCH", body: JSON.stringify({ closed: true }) },
      "token-organiser",
    );
    assert.equal(toggle.status, 200);
    assert.equal(toggle.body.closed, true);

    const publish = await request(
      "/api/review/entries/SX-TEST0001/decision",
      { method: "POST", body: JSON.stringify({ decision: "Shortlisted" }) },
      "token-organiser",
    );
    assert.equal(publish.status, 200);
    assert.equal(publish.body.status, "Shortlisted");

    const inbox = await request("/api/enquiries", {}, "token-organiser");
    assert.equal(inbox.status, 200);
    assert.equal(inbox.body.length >= 1, true);
  });

  it("rejects disallowed CORS origins", async () => {
    const res = await request(
      "/health",
      { headers: { Origin: "https://evil.example.com" } },
    );
    assert.equal(res.status, 403);
  });
});
