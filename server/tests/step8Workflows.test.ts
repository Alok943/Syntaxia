import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { ApiError } from "../src/errors.js";
import { evaluateEntryReviews, rankEntries } from "../src/ranking.js";
import type {
  AdminEntry,
  AuthenticatedUser,
  CompetitionSettings,
  DataGateway,
  Enquiry,
  TeamInvitation,
} from "../src/types.js";

function createStep8Harness() {
  const users: Record<string, AuthenticatedUser> = {
    "tok-lead1": { id: "u-lead1", email: "lead1@example.org", role: "student", accessToken: "tok-lead1" },
    "tok-lead2": { id: "u-lead2", email: "lead2@example.org", role: "student", accessToken: "tok-lead2" },
    "tok-member": { id: "u-member", email: "member@example.org", role: "student", accessToken: "tok-member" },
    "tok-j1": { id: "u-j1", email: "j1@example.org", role: "juror", accessToken: "tok-j1" },
    "tok-j2": { id: "u-j2", email: "j2@example.org", role: "juror", accessToken: "tok-j2" },
    "tok-org": { id: "u-org", email: "org@example.org", role: "organiser", accessToken: "tok-org" },
  };

  let settings: CompetitionSettings = {
    id: "syntaxia-2027",
    closed: false,
    effectiveStatus: "open",
    finalistCap: 2,
    maxDeckBytes: 20 * 1024 * 1024,
    opensAt: "2027-01-01T00:00:00+05:30",
    closesAt: "2027-02-28T23:59:59+05:30",
    reviewEnd: "2027-03-20T23:59:59+05:30",
    finaleStart: "2027-04-10T09:00:00+05:30",
    finaleEnd: "2027-04-11T19:00:00+05:30",
    rubric: [
      { key: "Clarity", max: 20 },
      { key: "Originality", max: 25 },
      { key: "Feasibility", max: 25 },
      { key: "Impact", max: 30 },
    ],
    winnersReleased: false,
    winnersReleasedAt: null,
  };

  const memberships = new Map<string, string>([
    ["u-lead1", "SX-001"],
    ["u-lead2", "SX-002"],
  ]);
  const invitations: TeamInvitation[] = [];
  const auditLogs: Array<{ action: string; targetId: string }> = [];
  const publishedBatches = new Set<string>();
  const enquiries: Enquiry[] = [
    { id: "enq-1", email: "ask@example.org", message: "Help please", createdAt: "2027-01-02T00:00:00Z", status: "new" },
  ];

  const entries: AdminEntry[] = [
    {
      id: "SX-001",
      email: "lead1@example.org",
      status: "Attendance confirmed",
      category: "College",
      team: "=Alpha",
      lead: "Lead One",
      institution: "IIT",
      city: "Delhi",
      members: "",
      title: "Winner 1",
      problem: "P",
      solution: "S",
      link: "",
      fileId: "d1",
      file: "d1.pdf",
      deckMimeType: "application/pdf",
      submitted: "2027-01-05T00:00:00Z",
      assignedJurorIds: ["u-j1", "u-j2"],
      stallCode: "A-01",
      pitchSlot: "Day 1 10:00",
      prizeRank: 1,
    },
    {
      id: "SX-002",
      email: "lead2@example.org",
      status: "Submitted",
      category: "School",
      team: "Beta",
      lead: "Lead Two",
      institution: "DPS",
      city: "Gurgaon",
      members: "",
      title: "Tie Candidate A",
      problem: "P",
      solution: "S",
      link: "",
      fileId: "d2",
      file: "d2.pdf",
      deckMimeType: "application/pdf",
      submitted: "2027-01-06T00:00:00Z",
      assignedJurorIds: ["u-j1"],
    },
    {
      id: "SX-003",
      email: "lead3@example.org",
      status: "Submitted",
      category: "School",
      team: "Gamma",
      lead: "Lead Three",
      institution: "KV",
      city: "Noida",
      members: "",
      title: "Tie Candidate B",
      problem: "P",
      solution: "S",
      link: "",
      fileId: "d3",
      file: "d3.pdf",
      deckMimeType: "application/pdf",
      submitted: "2027-01-07T00:00:00Z",
      assignedJurorIds: ["u-j1"],
    },
  ];

  const reviews = new Map<string, Array<{ jurorId: string; clarity: number; originality: number; feasibility: number; impact: number; totalScore: number; notes: string }>>([
    ["SX-001", [
      { jurorId: "u-j1", clarity: 19, originality: 24, feasibility: 23, impact: 29, totalScore: 95, notes: "SECRET_J1_NOTE" },
      { jurorId: "u-j2", clarity: 19, originality: 23, feasibility: 22, impact: 28, totalScore: 92, notes: "SECRET_J2_NOTE" },
    ]],
    ["SX-002", [
      { jurorId: "u-j1", clarity: 17, originality: 21, feasibility: 21, impact: 25, totalScore: 84, notes: "SECRET_NOTE" },
    ]],
    ["SX-003", [
      { jurorId: "u-j1", clarity: 17, originality: 21, feasibility: 21, impact: 25, totalScore: 84, notes: "SECRET_NOTE" },
    ]],
  ]);

  function decorate(entry: AdminEntry, user: AuthenticatedUser): AdminEntry {
    const evalRes = evaluateEntryReviews(
      entry.assignedJurorIds || [],
      reviews.get(entry.id) || [],
      user.id,
      user.role === "organiser",
    );
    return {
      ...entry,
      review: evalRes.myReview,
      score: evalRes.meanScore,
      meanScore: evalRes.meanScore,
      assignedCount: evalRes.assignedCount,
      reviewsCount: evalRes.reviewsCount,
      zeroReviews: evalRes.zeroReviews,
      incomplete: evalRes.incomplete,
      eligibleForRanking: evalRes.eligibleForRanking,
      assignedJurorIds: user.role === "organiser" ? entry.assignedJurorIds : undefined,
    };
  }

  const gateway: DataGateway = {
    async verifyToken(t) {
      if (!users[t]) throw new ApiError(401, "UNAUTHORIZED", "Invalid token");
      return users[t];
    },
    async getProfileSummary(u) {
      return { userId: u.id, email: u.email, role: u.role, name: u.email, institution: "", city: "" };
    },
    async getSettings() {
      return settings;
    },
    async setSubmissionsClosed(_u, closed) {
      settings = { ...settings, closed };
      return settings;
    },
    async updateSettings(_u, patch) {
      if (patch.opensAt && patch.closesAt && Date.parse(patch.opensAt) >= Date.parse(patch.closesAt)) {
        throw new ApiError(400, "VALIDATION_ERROR", "opensAt must precede closesAt");
      }
      if (patch.finalistCap !== undefined && patch.finalistCap < 1) {
        throw new ApiError(400, "VALIDATION_ERROR", "Cap below confirmed count");
      }
      if (patch.rubric && patch.rubric.reduce((s, r) => s + r.max, 0) !== 100) {
        throw new ApiError(400, "VALIDATION_ERROR", "Rubric must sum to 100");
      }
      settings = { ...settings, ...patch };
      return settings;
    },
    async getPublicWinners() {
      if (!settings.winnersReleased) return { released: false, releasedAt: null, winners: [] };
      return {
        released: true,
        releasedAt: settings.winnersReleasedAt,
        winners: [
          { rank: 1, prize: "₹1,00,000", team: "=Alpha", title: "Winner 1", category: "College", institution: "IIT", city: "Delhi" },
        ],
      };
    },
    async getMyEntry(u) {
      const e = entries.find((x) => x.email === u.email);
      if (!e) return null;
      const { review: _r, score: _s, ...safe } = e;
      return safe;
    },
    async saveDraft(u, draft) {
      if (memberships.has(u.id) && !entries.some((x) => x.email === u.email)) {
        throw new ApiError(409, "MEMBERSHIP_CONFLICT", "Already a member of another team.");
      }
      const created: AdminEntry = {
        id: "SX-NEW",
        email: u.email,
        status: "Draft",
        category: "School",
        team: draft.team || "",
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
        version: 1,
      };
      entries.push(created);
      return created;
    },
    async submitEntry(_u, _d) {
      throw new ApiError(501, "NOT_IMPLEMENTED", "Unused");
    },
    async confirmAttendance(u) {
      return this.respondAttendance!(u, "confirm");
    },
    async respondAttendance(u, action) {
      const e = entries.find((x) => x.email === u.email);
      if (!e) throw new ApiError(404, "NOT_FOUND", "Not found");
      if (action === "confirm" && e.status === "Attendance confirmed") return e;
      if (action === "decline" && e.status === "Attendance declined") return e;
      if (e.status !== "Shortlisted") throw new ApiError(409, "CONFLICT", "Not shortlisted");
      e.status = action === "confirm" ? "Attendance confirmed" : "Attendance declined";
      return e;
    },
    async createInvitation(u, invitedEmail) {
      const invite: TeamInvitation = {
        id: randomUUID(),
        teamId: memberships.get(u.id) || "",
        invitedEmail: invitedEmail.toLowerCase(),
        status: "pending",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        demoToken: "inv-" + randomUUID().slice(0, 8),
      };
      invitations.push(invite);
      return invite;
    },
    async listInvitations(u) {
      return {
        sent: invitations.filter((i) => i.teamId === memberships.get(u.id)),
        received: invitations.filter((i) => i.invitedEmail === u.email),
      };
    },
    async respondInvitation(u, token, accept) {
      const inv = invitations.find((i) => i.demoToken === token);
      if (!inv) throw new ApiError(404, "NOT_FOUND", "Invite not found");
      if (inv.invitedEmail !== u.email) throw new ApiError(403, "FORBIDDEN", "Wrong email");
      if (inv.status !== "pending") throw new ApiError(409, "CONFLICT", "Already used");
      if (accept) {
        if (memberships.has(u.id)) throw new ApiError(409, "MEMBERSHIP_CONFLICT", "Already on a team");
        memberships.set(u.id, inv.teamId);
        inv.status = "accepted";
      } else {
        inv.status = "declined";
      }
      return { invitationId: inv.id, teamId: inv.teamId, status: inv.status };
    },
    async revokeInvitation(_u, id) {
      const inv = invitations.find((i) => i.id === id);
      if (inv) inv.status = "revoked";
      return { ok: true };
    },
    async authorizeDeckUpload() {
      throw new ApiError(501, "NOT_IMPLEMENTED", "Unused");
    },
    async confirmDeckUpload() {
      throw new ApiError(501, "NOT_IMPLEMENTED", "Unused");
    },
    async getDeckDownloadUrl(_u, fileId, disposition) {
      return { signedUrl: `https://storage.invalid/${fileId}?d=${disposition}`, fileName: "deck.pdf", mimeType: "application/pdf" };
    },
    async listReviewEntries(u) {
      return entries
        .filter((e) => e.status !== "Draft")
        .filter((e) => u.role === "organiser" || e.assignedJurorIds?.includes(u.id))
        .map((e) => decorate(e, u));
    },
    async getRankingPreview(u) {
      const list = await this.listReviewEntries(u);
      const ranked = rankEntries(list, settings.finalistCap);
      return {
        finalistCap: settings.finalistCap,
        remainingCapacity: Math.max(0, settings.finalistCap - 1),
        confirmedCount: 1,
        shortlistedCount: 0,
        declinedCount: 0,
        hasCutoffTie: ranked.some((r) => r.isCutoffTie),
        incompleteEntries: [],
        zeroReviewEntries: [],
        ranked,
      };
    },
    async assignJurors(_u, id, jurorIds) {
      const e = entries.find((x) => x.id === id);
      if (!e) throw new ApiError(404, "NOT_FOUND", "Not found");
      e.assignedJurorIds = jurorIds;
      return e;
    },
    async saveReview(u, id, review) {
      const list = reviews.get(id) || [];
      list.push({
        jurorId: u.id,
        clarity: review.Clarity,
        originality: review.Originality,
        feasibility: review.Feasibility,
        impact: review.Impact,
        totalScore: review.Clarity + review.Originality + review.Feasibility + review.Impact,
        notes: review.notes || "",
      });
      reviews.set(id, list);
      return decorate(entries.find((x) => x.id === id)!, u);
    },
    async publishDecision(_u, id, decision) {
      const e = entries.find((x) => x.id === id);
      if (!e) throw new ApiError(404, "NOT_FOUND", "Not found");
      e.status = decision;
      return e;
    },
    async publishShortlistBatch(u, input) {
      if (publishedBatches.has(input.idempotencyKey)) {
        return { replayed: true, batchId: input.idempotencyKey, summary: { total: 0, shortlisted: 0, notSelected: 0 }, publishedAt: new Date().toISOString() };
      }
      const ranking = await this.getRankingPreview!(u);
      for (const d of input.decisions) {
        const row = ranking.ranked.find((r) => r.entryId === d.entryId);
        if (row?.isCutoffTie && !d.tieBreakReason?.trim()) {
          throw new ApiError(400, "VALIDATION_ERROR", "Tie-break reason required for cutoff tie.");
        }
      }
      for (const d of input.decisions) {
        const target = entries.find((e) => e.id === d.entryId)!;
        target.status = d.decision;
      }
      publishedBatches.add(input.idempotencyKey);
      return {
        replayed: false,
        batchId: input.idempotencyKey,
        summary: {
          total: input.decisions.length,
          shortlisted: input.decisions.filter((d) => d.decision === "Shortlisted").length,
          notSelected: input.decisions.filter((d) => d.decision === "Not selected").length,
        },
        publishedAt: new Date().toISOString(),
      };
    },
    async updateFinalist(_u, id, patch) {
      const e = entries.find((x) => x.id === id);
      if (!e) throw new ApiError(404, "NOT_FOUND", "Not found");
      if (patch.stallCode && entries.some((x) => x.id !== id && x.stallCode === patch.stallCode)) {
        throw new ApiError(409, "CONFLICT", "Duplicate stall");
      }
      if (patch.prizeRank != null && e.status !== "Attendance confirmed") {
        throw new ApiError(400, "VALIDATION_ERROR", "Only confirmed finalists can receive prizes");
      }
      Object.assign(e, patch);
      return e;
    },
    async releaseWinners(_u, key) {
      settings = { ...settings, winnersReleased: true, winnersReleasedAt: new Date().toISOString() };
      return { replayed: false, batchId: key, publishedAt: settings.winnersReleasedAt! };
    },
    async listTeams() {
      return entries.map((e) => ({
        teamId: e.id,
        entryId: e.id,
        teamName: e.team,
        leadName: e.lead,
        leadEmail: e.email,
        category: e.category,
        institution: e.institution,
        city: e.city,
        status: e.status,
        verifiedMembersCount: 1,
        pendingInvitesCount: 0,
        unresolvedMembersCount: 0,
        submittedAt: e.submitted,
      }));
    },
    async updateTeamMetadata(_u, teamId, input) {
      const e = entries.find((x) => x.id === teamId);
      if (!e) throw new ApiError(404, "NOT_FOUND", "Team not found");
      if (input.teamName) e.team = input.teamName;
      auditLogs.push({ action: "update_team_metadata", targetId: teamId });
      return (await this.listTeams!(_u)).find((t) => t.teamId === teamId)!;
    },
    async recordExportAudit(_u, kind) {
      auditLogs.push({ action: `export_csv_${kind}`, targetId: "syntaxia-2027" });
    },
    async submitEnquiry(input) {
      const id = randomUUID();
      return { ok: true, id, receivedAt: new Date().toISOString() };
    },
    async listEnquiries() {
      return enquiries;
    },
    async updateEnquiryStatus(_u, id, status) {
      const found = enquiries.find((e) => e.id === id);
      if (!found) throw new ApiError(404, "NOT_FOUND", "Not found");
      found.status = status;
      return found;
    },
  };

  return { gateway, auditLogs, invitations };
}

describe("Step 8 workflows: membership, rankings, publication, finalists, settings, CSV", () => {
  let server: Server;
  let baseUrl: string;
  let harness: ReturnType<typeof createStep8Harness>;

  before(async () => {
    harness = createStep8Harness();
    const app = createApp({ allowedOrigins: ["http://localhost:5173"], gateway: harness.gateway });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", () => r()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
  });

  async function req(path: string, init: RequestInit = {}, token?: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const contentType = res.headers.get("content-type") || "";
    const body = contentType.includes("text/csv")
      ? await res.text()
      : await res.json().catch(() => ({}));
    return { status: res.status, body, contentType };
  }

  it("enforces single-use verified invitations and blocks dual-team membership across lead/member roles", async () => {
    const created = await req(
      "/api/student/team/invitations",
      { method: "POST", body: JSON.stringify({ email: "member@example.org" }) },
      "tok-lead1",
    );
    assert.equal(created.status, 201);
    const token = created.body.demoToken;

    // Wrong account cannot accept
    const wrongUser = await req(
      "/api/student/team/invitations/respond",
      { method: "POST", body: JSON.stringify({ token, accept: true }) },
      "tok-lead2",
    );
    assert.equal(wrongUser.status, 403);

    // Intended member accepts once
    const accepted = await req(
      "/api/student/team/invitations/respond",
      { method: "POST", body: JSON.stringify({ token, accept: true }) },
      "tok-member",
    );
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.status, "accepted");

    // Replay fails (single-use)
    const replay = await req(
      "/api/student/team/invitations/respond",
      { method: "POST", body: JSON.stringify({ token, accept: true }) },
      "tok-member",
    );
    assert.equal(replay.status, 409);

    // Accepted member cannot also create a team as lead
    const dualTeam = await req(
      "/api/student/entry/draft",
      { method: "PUT", body: JSON.stringify({ expectedVersion: 0, team: "Second Team" }) },
      "tok-member",
    );
    assert.equal(dualTeam.status, 409);
    assert.equal(dualTeam.body.code, "MEMBERSHIP_CONFLICT");
  });

  it("requires tie-break reasons for cutoff ties, supports idempotent batch publish, and gates public winners", async () => {
    const beforeRelease = await req("/api/winners");
    assert.equal(beforeRelease.status, 200);
    assert.equal(beforeRelease.body.released, false);
    assert.equal(beforeRelease.body.winners.length, 0);

    const ranking = await req("/api/review/rankings", {}, "tok-org");
    assert.equal(ranking.status, 200);
    assert.equal(ranking.body.hasCutoffTie, true);

    // Missing tie-break reason rejected
    const rejected = await req(
      "/api/review/publish-batch",
      {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: "batch-1",
          decisions: [{ entryId: "SX-002", decision: "Shortlisted" }],
        }),
      },
      "tok-org",
    );
    assert.equal(rejected.status, 400);

    // Providing tie-break reason succeeds and replays idempotently
    const published = await req(
      "/api/review/publish-batch",
      {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: "batch-1",
          decisions: [{ entryId: "SX-002", decision: "Shortlisted", tieBreakReason: "Stronger field pilot" }],
        }),
      },
      "tok-org",
    );
    assert.equal(published.status, 200);
    assert.equal(published.body.replayed, false);

    const batchReplay = await req(
      "/api/review/publish-batch",
      {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: "batch-1",
          decisions: [{ entryId: "SX-002", decision: "Shortlisted", tieBreakReason: "Stronger field pilot" }],
        }),
      },
      "tok-org",
    );
    assert.equal(batchReplay.status, 200);
    assert.equal(batchReplay.body.replayed, true);

    // Duplicate stall and prize for unconfirmed finalist are rejected
    const dupStall = await req(
      "/api/review/finalists/SX-002",
      { method: "PATCH", body: JSON.stringify({ stallCode: "A-01" }) },
      "tok-org",
    );
    assert.equal(dupStall.status, 409);

    const badPrize = await req(
      "/api/review/finalists/SX-002",
      { method: "PATCH", body: JSON.stringify({ prizeRank: 2 }) },
      "tok-org",
    );
    assert.equal(badPrize.status, 400);

    // Explicit winners release exposes only approved fields (no email / no private notes)
    const release = await req(
      "/api/review/winners/release",
      { method: "POST", body: JSON.stringify({ idempotencyKey: "winners-1" }) },
      "tok-org",
    );
    assert.equal(release.status, 200);
    const winners = await req("/api/winners");
    assert.equal(winners.body.released, true);
    assert.equal("email" in winners.body.winners[0], false);
    assert.equal("notes" in winners.body.winners[0], false);
  });

  it("handles attendance decline idempotently, enquiry workflow, settings validation, and audited safe CSV export", async () => {
    const decline1 = await req(
      "/api/student/entry/attendance",
      { method: "POST", body: JSON.stringify({ action: "decline" }) },
      "tok-lead2",
    );
    assert.equal(decline1.status, 200);
    assert.equal(decline1.body.status, "Attendance declined");

    const decline2 = await req(
      "/api/student/entry/attendance",
      { method: "POST", body: JSON.stringify({ action: "decline" }) },
      "tok-lead2",
    );
    assert.equal(decline2.status, 200);
    assert.equal(decline2.body.status, "Attendance declined");

    const enqUpdate = await req(
      "/api/enquiries/enq-1",
      { method: "PATCH", body: JSON.stringify({ status: "resolved" }) },
      "tok-org",
    );
    assert.equal(enqUpdate.status, 200);
    assert.equal(enqUpdate.body.status, "resolved");

    const badDates = await req(
      "/api/settings",
      {
        method: "PATCH",
        body: JSON.stringify({ opensAt: "2027-05-01T00:00:00Z", closesAt: "2027-02-01T00:00:00Z" }),
      },
      "tok-org",
    );
    assert.equal(badDates.status, 400);

    // Non-organiser cannot export CSV
    const jurorCsv = await req("/api/admin/exports/submissions", {}, "tok-j1");
    assert.equal(jurorCsv.status, 403);

    // Organiser export neutralises formula (=Alpha -> '=Alpha), excludes private notes & signed URLs, and writes audit log
    const orgCsv = await req("/api/admin/exports/submissions", {}, "tok-org");
    assert.equal(orgCsv.status, 200);
    assert.match(orgCsv.contentType, /text\/csv/);
    assert.match(orgCsv.body, /'=Alpha/);
    assert.equal(orgCsv.body.includes("SECRET_J1_NOTE"), false);
    assert.equal(orgCsv.body.includes("signedUrl"), false);
    assert.ok(harness.auditLogs.some((a) => a.action === "export_csv_submissions"));
  });
});
