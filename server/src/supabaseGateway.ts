import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ServerConfig } from "./config.js";
import { ApiError } from "./errors.js";
import { MAX_DECK_BYTES, verifyDeckBuffer } from "./fileVerifier.js";
import {
  computeEffectiveWindowStatus,
  evaluateEntryReviews,
  rankEntries,
  type ReviewRecord,
} from "./ranking.js";
import type {
  AdminEntry,
  AuthenticatedUser,
  CompetitionSettings,
  DataGateway,
  DeckRecord,
  DeskOverviewCounts,
  DownloadAuthorization,
  DraftSaveInput,
  EmailService,
  Enquiry,
  EnquiryAck,
  EnquiryStatus,
  EntryCategory,
  EntryStatus,
  FinalistUpdateInput,
  PublishBatchInput,
  PublishBatchResult,
  RankingPreview,
  ReviewScores,
  SettingsUpdateInput,
  StaffJuror,
  StudentEntry,
  SubmitEntryInput,
  SubmitEntryResult,
  TeamDirectoryItem,
  TeamInvitation,
  TeamMetadataUpdateInput,
  UploadAuthorization,
  UserRole,
  WinnersPayload,
} from "./types.js";

const ALLOWED_DECK_MIME = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/octet-stream",
]);

const UPLOAD_TOKEN_TTL_MS = 15 * 60_000;
const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
const PRIZE_LABELS: Record<number, string> = {
  1: "₹1,00,000",
  2: "₹50,000",
  3: "₹30,000",
};

function normalizeRole(role: unknown): UserRole {
  if (role === "organiser" || role === "juror" || role === "student") {
    return role;
  }
  return "student";
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "deck.pdf";
}

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function mapRpcError(err: { message?: string; code?: string }): ApiError {
  const msg = String(err?.message || "Operation failed.");
  if (msg.includes("VERSION_CONFLICT")) {
    return new ApiError(
      409,
      "VERSION_CONFLICT",
      "Your draft was updated in another tab or device. Reload the latest version before saving.",
    );
  }
  if (msg.includes("MEMBERSHIP_CONFLICT")) {
    return new ApiError(409, "MEMBERSHIP_CONFLICT", msg.replace(/^MEMBERSHIP_CONFLICT:\s*/, ""));
  }
  if (msg.includes("ENTRY_LOCKED")) {
    return new ApiError(409, "ENTRY_LOCKED", "Your entry is already submitted and locked.");
  }
  if (msg.includes("INCOMPLETE_REVIEWS")) {
    return new ApiError(409, "INCOMPLETE_REVIEWS", msg.replace(/^INCOMPLETE_REVIEWS:\s*/, ""));
  }
  if (msg.includes("SUBMISSIONS_CLOSED")) {
    return new ApiError(409, "SUBMISSIONS_CLOSED", msg.replace(/^SUBMISSIONS_CLOSED:\s*/, ""));
  }
  if (msg.includes("SUBMISSIONS_NOT_OPEN")) {
    return new ApiError(409, "SUBMISSIONS_NOT_OPEN", msg.replace(/^SUBMISSIONS_NOT_OPEN:\s*/, ""));
  }
  if (msg.includes("100 finalist places filled")) {
    return new ApiError(409, "CAPACITY_REACHED", "100 finalist places filled.");
  }
  if (msg.includes("VALIDATION_ERROR")) {
    return new ApiError(400, "VALIDATION_ERROR", msg.replace(/^VALIDATION_ERROR:\s*/, ""));
  }
  if (msg.includes("FORBIDDEN")) {
    return new ApiError(403, "FORBIDDEN", msg.replace(/^FORBIDDEN:\s*/, ""));
  }
  if (msg.includes("UNAUTHORIZED")) {
    return new ApiError(401, "UNAUTHORIZED", msg.replace(/^UNAUTHORIZED:\s*/, ""));
  }
  if (msg.includes("NOT_FOUND")) {
    return new ApiError(404, "NOT_FOUND", msg.replace(/^NOT_FOUND:\s*/, ""));
  }
  if (msg.includes("CONFLICT")) {
    return new ApiError(409, "CONFLICT", msg.replace(/^CONFLICT:\s*/, ""));
  }
  return new ApiError(500, "DATABASE_ERROR", msg);
}

export class SupabaseDataGateway implements DataGateway {
  private config: ServerConfig;
  private anonClient: SupabaseClient;
  private serviceClient: SupabaseClient | null;

  constructor(config: ServerConfig) {
    this.config = config;
    this.anonClient = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    this.serviceClient = config.supabaseServiceRoleKey
      ? createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;
  }

  private userClient(accessToken: string): SupabaseClient {
    return createClient(this.config.supabaseUrl, this.config.supabasePublishableKey, {
      global: {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  private requirePrivilegedClient(): SupabaseClient {
    if (!this.serviceClient) {
      throw new ApiError(
        503,
        "SERVICE_UNAVAILABLE",
        "Privileged backend credentials are not configured on the server.",
      );
    }
    return this.serviceClient;
  }

  private async cleanupSupersededDeck(deckId: string | null | undefined): Promise<void> {
    if (!deckId || !this.serviceClient) return;
    try {
      const { data: objectPath } = await this.serviceClient.rpc("cleanup_unreferenced_deck", {
        p_deck_id: deckId,
      });
      if (typeof objectPath === "string" && objectPath) {
        await this.serviceClient.storage.from("decks").remove([objectPath]).catch(() => {});
      }
    } catch {
      // Best-effort cleanup after commit.
    }
  }

  async verifyToken(accessToken: string): Promise<AuthenticatedUser> {
    const { data, error } = await this.anonClient.auth.getUser(accessToken);
    if (error || !data.user || !data.user.email) {
      throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired session.");
    }

    const client = this.userClient(accessToken);
    const { data: profile, error: profileErr } = await client
      .from("profiles")
      .select("role")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileErr) {
      throw new ApiError(500, "PROFILE_LOOKUP_FAILED", "Could not verify user permissions.");
    }

    let role: UserRole = "student";
    if (profile?.role) {
      role = normalizeRole(profile.role);
    } else if (this.serviceClient) {
      await this.serviceClient.from("profiles").upsert(
        { id: data.user.id, email: data.user.email.toLowerCase(), role: "student" },
        { onConflict: "id", ignoreDuplicates: true },
      );
    }

    return {
      id: data.user.id,
      email: data.user.email.toLowerCase(),
      role,
      accessToken,
    };
  }

  async getProfileSummary(user: AuthenticatedUser) {
    const client = this.userClient(user.accessToken);
    const { data } = await client
      .from("profiles")
      .select("name, institution, city")
      .eq("id", user.id)
      .maybeSingle();

    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      name: data?.name || "",
      institution: data?.institution || "",
      city: data?.city || "",
    };
  }

  private mapSettings(data: Record<string, any>): CompetitionSettings {
    const base = {
      id: data.id,
      closed: Boolean(data.manual_close),
      finalistCap: data.finalist_cap,
      maxDeckBytes: data.max_deck_bytes,
      opensAt: data.opens_at,
      closesAt: data.closes_at,
      reviewEnd: data.review_end,
      finaleStart: data.finale_start,
      finaleEnd: data.finale_end,
      rubric: Array.isArray(data.rubric) ? data.rubric : undefined,
      winnersReleased: Boolean(data.winners_released),
      winnersReleasedAt: data.winners_released_at || null,
    };
    return {
      ...base,
      effectiveStatus: computeEffectiveWindowStatus(base),
    };
  }

  async getSettings(): Promise<CompetitionSettings> {
    const { data, error } = await this.anonClient
      .from("competitions")
      .select("*")
      .eq("id", this.config.competitionId)
      .single();

    if (error || !data) {
      throw new ApiError(500, "SETTINGS_ERROR", "Could not load competition settings.");
    }
    return this.mapSettings(data);
  }

  async setSubmissionsClosed(
    user: AuthenticatedUser,
    closed: boolean,
  ): Promise<CompetitionSettings> {
    return this.updateSettings(user, { closed });
  }

  async updateSettings(
    user: AuthenticatedUser,
    patch: SettingsUpdateInput,
  ): Promise<CompetitionSettings> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can update competition settings.");
    }

    const current = await this.getSettings();
    const nextOpens = patch.opensAt ?? current.opensAt!;
    const nextCloses = patch.closesAt ?? current.closesAt!;
    const nextReviewEnd = patch.reviewEnd ?? current.reviewEnd!;
    const nextFinaleStart = patch.finaleStart ?? current.finaleStart!;
    const nextFinaleEnd = patch.finaleEnd ?? current.finaleEnd!;

    const tOpen = Date.parse(nextOpens);
    const tClose = Date.parse(nextCloses);
    const tReview = Date.parse(nextReviewEnd);
    const tStart = Date.parse(nextFinaleStart);
    const tEnd = Date.parse(nextFinaleEnd);
    if (
      [tOpen, tClose, tReview, tStart, tEnd].some((n) => Number.isNaN(n)) ||
      !(tOpen < tClose && tClose <= tReview && tReview <= tStart && tStart <= tEnd)
    ) {
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Competition dates must follow: opens < closes ≤ review end ≤ finale start ≤ finale end.",
      );
    }

    const client = this.userClient(user.accessToken);
    if (patch.finalistCap !== undefined) {
      const { count } = await client
        .from("entries")
        .select("id", { count: "exact", head: true })
        .eq("competition_id", this.config.competitionId)
        .in("state", ["Shortlisted", "Attendance confirmed"]);
      if (patch.finalistCap < (count || 0)) {
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          `Finalist cap cannot be lower than current selected/confirmed count (${count || 0}).`,
        );
      }
    }

    if (patch.rubric !== undefined) {
      const total = patch.rubric.reduce((s, r) => s + Number(r.max || 0), 0);
      if (total !== 100) {
        throw new ApiError(400, "VALIDATION_ERROR", "Rubric criteria maxima must sum to 100.");
      }
      const { count: reviewCount } = await client
        .from("reviews")
        .select("id", { count: "exact", head: true });
      const changed = JSON.stringify(patch.rubric) !== JSON.stringify(current.rubric);
      if (changed && (reviewCount || 0) > 0) {
        throw new ApiError(
          409,
          "CONFLICT",
          "Cannot alter rubric weights after reviews have already been recorded.",
        );
      }
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.closed !== undefined) updatePayload.manual_close = patch.closed;
    if (patch.opensAt !== undefined) updatePayload.opens_at = patch.opensAt;
    if (patch.closesAt !== undefined) updatePayload.closes_at = patch.closesAt;
    if (patch.reviewEnd !== undefined) updatePayload.review_end = patch.reviewEnd;
    if (patch.finaleStart !== undefined) updatePayload.finale_start = patch.finaleStart;
    if (patch.finaleEnd !== undefined) updatePayload.finale_end = patch.finaleEnd;
    if (patch.finalistCap !== undefined) updatePayload.finalist_cap = patch.finalistCap;
    if (patch.maxDeckBytes !== undefined) updatePayload.max_deck_bytes = patch.maxDeckBytes;
    if (patch.rubric !== undefined) updatePayload.rubric = patch.rubric;

    const { data, error } = await client
      .from("competitions")
      .update(updatePayload)
      .eq("id", this.config.competitionId)
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(500, "SETTINGS_UPDATE_FAILED", "Could not update competition settings.");
    }

    if (this.serviceClient) {
      await this.serviceClient.from("audit_logs").insert({
        actor_id: user.id,
        action: "update_settings",
        target_type: "competition",
        target_id: this.config.competitionId,
        metadata: updatePayload,
      });
    }

    return this.mapSettings(data);
  }

  async getPublicWinners(): Promise<WinnersPayload> {
    const settings = await this.getSettings();
    if (!settings.winnersReleased) {
      return { released: false, releasedAt: null, winners: [] };
    }
    const privileged = this.requirePrivilegedClient();
    const { data, error } = await privileged
      .from("decisions")
      .select(
        "prize_rank, entries!inner(title, state, teams!inner(team_name, category, institution, city))",
      )
      .eq("competition_id", this.config.competitionId)
      .in("prize_rank", [1, 2, 3])
      .order("prize_rank", { ascending: true });

    if (error) {
      throw new ApiError(500, "WINNERS_LOAD_FAILED", "Could not load released winners.");
    }

    return {
      released: true,
      releasedAt: settings.winnersReleasedAt || null,
      winners: (data || []).map((row: any) => ({
        rank: row.prize_rank as 1 | 2 | 3,
        prize: PRIZE_LABELS[row.prize_rank] || "",
        team: row.entries.teams.team_name,
        title: row.entries.title,
        category: row.entries.teams.category as EntryCategory,
        institution: row.entries.teams.institution,
        city: row.entries.teams.city,
      })),
    };
  }

  private mapStudentEntry(
    team: Record<string, any>,
    entry: Record<string, any>,
    membersRows: Array<{ member_name: string; profile_id?: string | null }>,
    deck: Record<string, any> | null,
    decision: Record<string, any> | null,
  ): StudentEntry {
    const snap = entry.submitted_lead_snapshot || null;
    const unresolvedMembersCount = membersRows.filter((m) => !m.profile_id).length;
    return {
      id: entry.public_code,
      email: snap?.email || team.lead_email || "",
      status: entry.state as EntryStatus,
      category: (snap?.category || team.category || "School") as EntryCategory,
      team: team.team_name || "",
      lead: snap?.name || team.lead_name || "",
      institution: snap?.institution || team.institution || "",
      city: snap?.city || team.city || "",
      members: membersRows.map((m) => m.member_name).join(", "),
      title: entry.title || "",
      problem: entry.problem || "",
      solution: entry.solution || "",
      link: entry.prototype_url || "",
      fileId: deck?.id || entry.deck_id || "",
      file: deck?.file_name || "",
      submitted: entry.submitted_at || null,
      attendanceConfirmedAt: decision?.attendance_confirmed_at || null,
      attendanceDeclinedAt: decision?.attendance_declined_at || null,
      stallCode: decision?.stall_code || null,
      pitchSlot: decision?.pitch_slot || null,
      prizeRank: decision?.prize_rank ?? null,
      submittedLeadSnapshot: snap,
      unresolvedMembersCount,
      version: entry.version,
      updatedAt: entry.updated_at || null,
    };
  }

  async getMyEntry(user: AuthenticatedUser): Promise<StudentEntry | null> {
    const client = this.userClient(user.accessToken);
    const { data: team, error: teamErr } = await client
      .from("teams")
      .select("id, team_name, category, institution, city")
      .eq("competition_id", this.config.competitionId)
      .eq("lead_id", user.id)
      .maybeSingle();

    if (teamErr) {
      throw new ApiError(500, "ENTRY_LOAD_FAILED", "Could not load your team.");
    }
    if (!team) return null;

    const [{ data: entry }, { data: profile }, { data: membersRows }] = await Promise.all([
      client.from("entries").select("*").eq("team_id", team.id).maybeSingle(),
      client.from("profiles").select("name, email").eq("id", user.id).maybeSingle(),
      client
        .from("team_members")
        .select("member_name, profile_id")
        .eq("team_id", team.id)
        .order("created_at"),
    ]);

    if (!entry) return null;

    let deck: Record<string, any> | null = null;
    if (entry.deck_id) {
      const { data: deckRow } = await client
        .from("decks")
        .select("id, file_name")
        .eq("id", entry.deck_id)
        .maybeSingle();
      deck = deckRow;
    }

    const { data: decision } = await client
      .from("decisions")
      .select("attendance_confirmed_at, attendance_declined_at, stall_code, pitch_slot, prize_rank")
      .eq("entry_id", entry.id)
      .maybeSingle();

    return this.mapStudentEntry(
      { ...team, lead_name: profile?.name || "", lead_email: profile?.email || user.email },
      entry,
      membersRows || [],
      deck,
      decision,
    );
  }

  async saveDraft(user: AuthenticatedUser, draft: DraftSaveInput): Promise<StudentEntry> {
    const client = this.userClient(user.accessToken);
    const teammates = String(draft.members || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const { data, error } = await client.rpc("save_entry_draft", {
      p_competition_id: this.config.competitionId,
      p_expected_version: draft.expectedVersion ?? null,
      p_public_code: draft.id || null,
      p_team_name: draft.team || "",
      p_lead_name: draft.lead || "",
      p_category: draft.category === "College" ? "College" : "School",
      p_institution: draft.institution || "",
      p_city: draft.city || "",
      p_members: teammates,
      p_title: draft.title || "",
      p_problem: draft.problem || "",
      p_solution: draft.solution || "",
      p_prototype_url: draft.link || "",
      p_deck_id: draft.fileId || null,
    });

    if (error) throw mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    await this.cleanupSupersededDeck(row?.superseded_deck_id);

    const loaded = await this.getMyEntry(user);
    if (!loaded) throw new ApiError(500, "ENTRY_LOAD_FAILED", "Could not reload saved entry.");
    return loaded;
  }

  async submitEntry(user: AuthenticatedUser, draft: SubmitEntryInput): Promise<SubmitEntryResult> {
    const client = this.userClient(user.accessToken);
    const teammates = String(draft.members || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const { data, error } = await client.rpc("submit_entry", {
      p_competition_id: this.config.competitionId,
      p_expected_version: draft.expectedVersion ?? null,
      p_idempotency_key: draft.idempotencyKey || null,
      p_public_code: draft.id || null,
      p_team_name: draft.team || "",
      p_lead_name: draft.lead || "",
      p_category: draft.category === "College" ? "College" : "School",
      p_institution: draft.institution || "",
      p_city: draft.city || "",
      p_members: teammates,
      p_title: draft.title || "",
      p_problem: draft.problem || "",
      p_solution: draft.solution || "",
      p_prototype_url: draft.link || "",
      p_deck_id: draft.fileId || null,
      p_terms_accepted: Boolean(draft.termsAccepted),
      p_terms_version: draft.termsVersion || "2027-v1",
      p_guardian_consent: Boolean(draft.guardianConsent),
    });

    if (error) throw mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    await this.cleanupSupersededDeck(row?.superseded_deck_id);

    const loaded = await this.getMyEntry(user);
    if (!loaded) throw new ApiError(500, "ENTRY_LOAD_FAILED", "Could not reload submitted entry.");

    return {
      entry: loaded,
      replayed: Boolean(row?.replayed),
      notificationEventKey: row?.notification_event_key || undefined,
      recipientEmail: row?.recipient_email || user.email,
    };
  }

  async confirmAttendance(user: AuthenticatedUser): Promise<StudentEntry> {
    return this.respondAttendance(user, "confirm");
  }

  async respondAttendance(
    user: AuthenticatedUser,
    action: "confirm" | "decline",
  ): Promise<StudentEntry> {
    const client = this.userClient(user.accessToken);
    const { error } = await client.rpc("respond_entry_attendance", {
      p_competition_id: this.config.competitionId,
      p_action: action,
    });
    if (error) throw mapRpcError(error);
    const updated = await this.getMyEntry(user);
    if (!updated) throw new ApiError(500, "ENTRY_LOAD_FAILED", "Could not reload entry.");
    return updated;
  }

  async createInvitation(user: AuthenticatedUser, invitedEmail: string): Promise<TeamInvitation> {
    const email = invitedEmail.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      throw new ApiError(400, "VALIDATION_ERROR", "Enter a valid teammate email.");
    }
    if (email === user.email) {
      throw new ApiError(400, "VALIDATION_ERROR", "You cannot invite yourself.");
    }

    const privileged = this.requirePrivilegedClient();
    const { data: team } = await privileged
      .from("teams")
      .select("id, team_name")
      .eq("competition_id", this.config.competitionId)
      .eq("lead_id", user.id)
      .maybeSingle();

    if (!team) {
      throw new ApiError(400, "VALIDATION_ERROR", "Save your team draft before inviting teammates.");
    }

    const { data: entry } = await privileged
      .from("entries")
      .select("state")
      .eq("team_id", team.id)
      .maybeSingle();
    if (entry && entry.state !== "Draft") {
      throw new ApiError(409, "ENTRY_LOCKED", "Cannot invite teammates after submission.");
    }

    const { count: verifiedCount } = await privileged
      .from("competition_memberships")
      .select("profile_id", { count: "exact", head: true })
      .eq("team_id", team.id);
    if ((verifiedCount || 0) >= 4) {
      throw new ApiError(400, "VALIDATION_ERROR", "Team already has four verified members.");
    }

    const rawToken = randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    const { data, error } = await privileged
      .from("team_invitations")
      .insert({
        competition_id: this.config.competitionId,
        team_id: team.id,
        invited_email: email,
        invited_by: user.id,
        token_hash: hashToken(rawToken),
        status: "pending",
        expires_at: expiresAt,
      })
      .select("id, team_id, invited_email, status, expires_at, responded_at, created_at")
      .single();

    if (error || !data) {
      throw new ApiError(500, "INVITE_FAILED", "Could not create team invitation.");
    }

    return {
      id: data.id,
      teamId: data.team_id,
      teamName: team.team_name,
      invitedEmail: data.invited_email,
      status: data.status,
      expiresAt: data.expires_at,
      respondedAt: data.responded_at,
      createdAt: data.created_at,
    };
  }

  async listInvitations(user: AuthenticatedUser) {
    const client = this.userClient(user.accessToken);
    const [{ data: team }, { data: receivedRows }] = await Promise.all([
      client
        .from("teams")
        .select("id, team_name")
        .eq("competition_id", this.config.competitionId)
        .eq("lead_id", user.id)
        .maybeSingle(),
      client
        .from("team_invitations")
        .select("id, team_id, invited_email, status, expires_at, responded_at, created_at")
        .ilike("invited_email", user.email)
        .order("created_at", { ascending: false }),
    ]);

    let sentRows: any[] = [];
    if (team) {
      const { data } = await client
        .from("team_invitations")
        .select("id, team_id, invited_email, status, expires_at, responded_at, created_at")
        .eq("team_id", team.id)
        .order("created_at", { ascending: false });
      sentRows = data || [];
    }

    const mapRow = (row: any, teamName?: string): TeamInvitation => ({
      id: row.id,
      teamId: row.team_id,
      teamName,
      invitedEmail: row.invited_email,
      status: row.status,
      expiresAt: row.expires_at,
      respondedAt: row.responded_at,
      createdAt: row.created_at,
    });

    return {
      sent: sentRows.map((r) => mapRow(r, team?.team_name)),
      received: (receivedRows || []).map((r) => mapRow(r)),
    };
  }

  async respondInvitation(user: AuthenticatedUser, token: string, accept: boolean) {
    const client = this.userClient(user.accessToken);
    const { data, error } = await client.rpc("accept_team_invitation", {
      p_token_hash: hashToken(token.trim()),
      p_accept: accept,
    });
    if (error) throw mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    return {
      invitationId: row.invitation_id,
      teamId: row.team_id,
      status: row.status,
    };
  }

  async revokeInvitation(user: AuthenticatedUser, invitationId: string): Promise<{ ok: true }> {
    const privileged = this.requirePrivilegedClient();
    const { data: invite } = await privileged
      .from("team_invitations")
      .select("id, invited_by, status")
      .eq("id", invitationId)
      .maybeSingle();

    if (!invite || invite.invited_by !== user.id) {
      throw new ApiError(403, "FORBIDDEN", "Invitation not found or not owned by you.");
    }
    if (invite.status !== "pending") {
      throw new ApiError(409, "CONFLICT", "Only pending invitations can be revoked.");
    }
    await privileged
      .from("team_invitations")
      .update({ status: "revoked", responded_at: new Date().toISOString() })
      .eq("id", invitationId);
    return { ok: true };
  }

  async processNotificationJob(eventKey: string, emailService: EmailService): Promise<void> {
    if (!this.serviceClient) return;
    const { data: job } = await this.serviceClient
      .from("notification_jobs")
      .select("*")
      .eq("event_key", eventKey)
      .maybeSingle();
    if (!job || job.status === "sent") return;

    try {
      const publicCode = String(job.payload?.public_code || "");
      const result = await emailService.sendNotification({
        eventKey: job.event_key,
        to: job.recipient_email,
        subject: `Syntaxia submission receipt (${publicCode})`,
        html: `<p>Your team's entry <strong>${publicCode}</strong> was submitted and locked.</p>`,
        text: `Your team's entry ${publicCode} was submitted and locked.`,
      });
      await this.serviceClient
        .from("notification_jobs")
        .update(
          result.sent
            ? {
                status: "sent",
                sent_at: new Date().toISOString(),
                attempts: Number(job.attempts || 0) + 1,
                last_error: null,
              }
            : {
                attempts: Number(job.attempts || 0) + 1,
                last_error: result.skippedReason || "Email provider not configured.",
              },
        )
        .eq("id", job.id);
    } catch (err) {
      await this.serviceClient
        .from("notification_jobs")
        .update({
          status: "failed",
          attempts: Number(job.attempts || 0) + 1,
          last_error: err instanceof Error ? err.message : "Email dispatch failed.",
        })
        .eq("id", job.id);
    }
  }

  async authorizeDeckUpload(
    user: AuthenticatedUser,
    input: { fileName: string; mimeType: string; sizeBytes: number },
  ): Promise<UploadAuthorization> {
    if (
      !/\.(pdf|pptx)$/i.test(input.fileName) ||
      input.sizeBytes <= 0 ||
      input.sizeBytes > MAX_DECK_BYTES
    ) {
      throw new ApiError(400, "VALIDATION_ERROR", "Choose a non-empty PDF or PPTX up to 20 MB.");
    }
    if (input.mimeType && !ALLOWED_DECK_MIME.has(input.mimeType.toLowerCase())) {
      throw new ApiError(400, "VALIDATION_ERROR", "Unsupported presentation file type.");
    }

    const existing = await this.getMyEntry(user);
    if (existing && existing.status !== "Draft") {
      throw new ApiError(409, "ENTRY_LOCKED", "Your entry is already submitted and locked.");
    }

    const privileged = this.requirePrivilegedClient();
    const uploadId = randomUUID();
    const safeName = sanitizeFilename(input.fileName);
    const objectPath = `${user.id}/${uploadId}-${safeName}`;
    const expiresAt = new Date(Date.now() + UPLOAD_TOKEN_TTL_MS).toISOString();

    const { error: insertErr } = await privileged.from("deck_uploads").insert({
      id: uploadId,
      owner_id: user.id,
      object_path: objectPath,
      expected_file_name: safeName,
      expected_mime_type: input.mimeType || "application/octet-stream",
      max_bytes: MAX_DECK_BYTES,
      status: "pending",
      expires_at: expiresAt,
    });
    if (insertErr) {
      throw new ApiError(500, "STORAGE_ERROR", "Could not register upload authorisation.");
    }

    const client = this.userClient(user.accessToken);
    const { data, error } = await client.storage.from("decks").createSignedUploadUrl(objectPath);
    if (error || !data) {
      await privileged.from("deck_uploads").delete().eq("id", uploadId);
      throw new ApiError(500, "STORAGE_ERROR", "Could not prepare deck upload.");
    }

    return { uploadId, objectPath, signedUrl: data.signedUrl, token: data.token, expiresAt };
  }

  async confirmDeckUpload(
    user: AuthenticatedUser,
    input: { uploadId: string; objectPath: string },
  ): Promise<DeckRecord> {
    const privileged = this.requirePrivilegedClient();
    const { data: upload, error: lookupErr } = await privileged
      .from("deck_uploads")
      .select("*")
      .eq("id", input.uploadId)
      .eq("owner_id", user.id)
      .eq("object_path", input.objectPath)
      .maybeSingle();

    if (lookupErr || !upload) {
      throw new ApiError(403, "FORBIDDEN", "Upload authorisation not found.");
    }
    if (upload.consumed_at || upload.status !== "pending") {
      throw new ApiError(409, "CONFLICT", "Upload authorisation has already been used.");
    }
    if (new Date(upload.expires_at).getTime() < Date.now()) {
      await privileged
        .from("deck_uploads")
        .update({ status: "expired", consumed_at: new Date().toISOString() })
        .eq("id", upload.id);
      await privileged.storage.from("decks").remove([upload.object_path]).catch(() => {});
      throw new ApiError(400, "VALIDATION_ERROR", "Upload authorisation expired. Upload again.");
    }

    const { data: fileBlob, error: downloadErr } = await privileged.storage
      .from("decks")
      .download(upload.object_path);

    if (downloadErr || !fileBlob) {
      await privileged
        .from("deck_uploads")
        .update({ status: "rejected", consumed_at: new Date().toISOString() })
        .eq("id", upload.id);
      throw new ApiError(400, "VALIDATION_ERROR", "Uploaded file is missing from storage.");
    }

    const buffer = Buffer.from(await fileBlob.arrayBuffer());
    let verified;
    try {
      verified = verifyDeckBuffer(buffer, upload.expected_file_name, upload.expected_mime_type);
    } catch (err) {
      await privileged.storage.from("decks").remove([upload.object_path]).catch(() => {});
      await privileged
        .from("deck_uploads")
        .update({ status: "rejected", consumed_at: new Date().toISOString() })
        .eq("id", upload.id);
      throw err;
    }

    const nowIso = new Date().toISOString();
    const { data: deck, error: deckErr } = await privileged
      .from("decks")
      .insert({
        owner_id: user.id,
        object_path: upload.object_path,
        file_name: upload.expected_file_name,
        mime_type: verified.canonicalMimeType,
        size_bytes: verified.sizeBytes,
        verification_status: "verified",
        verified_at: nowIso,
        sha256: verified.sha256,
        scan_result: "pending",
      })
      .select("id, file_name, mime_type, size_bytes, verification_status, scan_result")
      .single();

    if (deckErr || !deck) {
      if (deckErr?.code === "23505") {
        throw new ApiError(409, "CONFLICT", "Upload authorisation has already been used.");
      }
      throw new ApiError(500, "STORAGE_ERROR", "Could not record verified presentation.");
    }

    await privileged
      .from("deck_uploads")
      .update({ status: "confirmed", consumed_at: nowIso })
      .eq("id", upload.id);

    return {
      fileId: deck.id,
      fileName: deck.file_name,
      mimeType: deck.mime_type,
      sizeBytes: deck.size_bytes,
      verificationStatus: deck.verification_status,
      scanResult: deck.scan_result,
    };
  }

  async getDeckDownloadUrl(
    user: AuthenticatedUser,
    fileId: string,
    disposition: "inline" | "attachment" = "attachment",
  ): Promise<DownloadAuthorization> {
    const client = this.userClient(user.accessToken);
    const { data: deck, error } = await client
      .from("decks")
      .select("id, object_path, file_name, mime_type")
      .eq("id", fileId)
      .maybeSingle();

    if (error || !deck) {
      throw new ApiError(403, "FORBIDDEN", "Deck unavailable or access denied.");
    }

    const { data: signed, error: signErr } = await client.storage
      .from("decks")
      .createSignedUrl(
        deck.object_path,
        60,
        disposition === "attachment" ? { download: deck.file_name } : undefined,
      );

    if (signErr || !signed) {
      throw new ApiError(500, "STORAGE_ERROR", "Could not generate deck link.");
    }

    return {
      signedUrl: signed.signedUrl,
      fileName: deck.file_name,
      mimeType: deck.mime_type,
    };
  }

  async listReviewEntries(user: AuthenticatedUser): Promise<AdminEntry[]> {
    if (user.role !== "juror" && user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Staff permissions required.");
    }

    const client = this.userClient(user.accessToken);
    const { data: entries, error } = await client
      .from("entries")
      .select(
        "id, public_code, title, problem, solution, prototype_url, deck_id, state, submitted_at, version, submitted_lead_snapshot, teams!inner(id, lead_id, team_name, category, institution, city)",
      )
      .neq("state", "Draft")
      .order("submitted_at", { ascending: false });

    if (error) throw new ApiError(500, "REVIEW_LIST_FAILED", "Could not load submissions.");
    const entryIds = (entries || []).map((e: any) => e.id);
    if (entryIds.length === 0) return [];

    const [
      { data: reviews },
      { data: assignments },
      { data: decks },
      { data: members },
      { data: decisions },
    ] = await Promise.all([
      client.from("reviews").select("*").in("entry_id", entryIds),
      client.from("assignments").select("entry_id, juror_id").in("entry_id", entryIds),
      client
        .from("decks")
        .select("id, file_name, mime_type")
        .in("id", (entries || []).map((e: any) => e.deck_id).filter(Boolean)),
      client
        .from("team_members")
        .select("team_id, member_name, profile_id")
        .in("team_id", (entries || []).map((e: any) => e.teams.id)),
      client
        .from("decisions")
        .select(
          "entry_id, stall_code, pitch_slot, prize_rank, tie_break_reason, replacement_for_entry_id, attendance_confirmed_at, attendance_declined_at",
        )
        .in("entry_id", entryIds),
    ]);

    const deckMap = new Map<string, { file_name: string; mime_type: string }>(
      (decks || []).map((d: any) => [d.id, { file_name: d.file_name, mime_type: d.mime_type }]),
    );
    const memberMap = new Map<string, Array<{ member_name: string; profile_id: string | null }>>();
    for (const m of members || []) {
      const list = memberMap.get(m.team_id) || [];
      list.push(m);
      memberMap.set(m.team_id, list);
    }
    const decisionMap = new Map<string, any>((decisions || []).map((d: any) => [d.entry_id, d]));

    return (entries || []).map((row: any): AdminEntry => {
      const entryReviews: ReviewRecord[] = (reviews || [])
        .filter((r: any) => r.entry_id === row.id)
        .map((r: any) => ({
          jurorId: r.juror_id,
          clarity: Number(r.clarity),
          originality: Number(r.originality),
          feasibility: Number(r.feasibility),
          impact: Number(r.impact),
          totalScore: Number(r.total_score ?? r.clarity + r.originality + r.feasibility + r.impact),
          notes: r.private_notes || "",
          reviewedAt: r.reviewed_at,
        }));

      const assignedJurorIds = (assignments || [])
        .filter((a: any) => a.entry_id === row.id)
        .map((a: any) => a.juror_id);

      // Strictly viewer-scoped: NO fallback to another juror's review!
      const evaluation = evaluateEntryReviews(
        assignedJurorIds,
        entryReviews,
        user.id,
        user.role === "organiser",
      );

      const dec = decisionMap.get(row.id) || null;
      const deckInfo = row.deck_id ? deckMap.get(row.deck_id) : null;
      const rowMembers = memberMap.get(row.teams.id) || [];
      const snap = row.submitted_lead_snapshot || null;

      return {
        id: row.public_code,
        email: "",
        status: row.state as EntryStatus,
        category: (snap?.category || row.teams.category || "School") as EntryCategory,
        team: row.teams.team_name || "",
        lead: snap?.name || "",
        institution: snap?.institution || row.teams.institution || "",
        city: snap?.city || row.teams.city || "",
        members: rowMembers.map((m) => m.member_name).join(", "),
        unresolvedMembersCount: rowMembers.filter((m) => !m.profile_id).length,
        title: row.title || "",
        problem: row.problem || "",
        solution: row.solution || "",
        link: row.prototype_url || "",
        fileId: row.deck_id || "",
        file: deckInfo?.file_name || "",
        deckMimeType: deckInfo?.mime_type || null,
        submitted: row.submitted_at || null,
        version: row.version,
        review: evaluation.myReview,
        score: evaluation.meanScore !== null ? Math.round(evaluation.meanScore * 100) / 100 : null,
        meanScore: evaluation.meanScore,
        assignedJurorIds: user.role === "organiser" ? assignedJurorIds : undefined,
        assignedCount: evaluation.assignedCount,
        reviewsCount: evaluation.reviewsCount,
        zeroReviews: evaluation.zeroReviews,
        incomplete: evaluation.incomplete,
        eligibleForRanking: evaluation.eligibleForRanking,
        stallCode: dec?.stall_code || null,
        pitchSlot: dec?.pitch_slot || null,
        prizeRank: dec?.prize_rank ?? null,
        tieBreakReason: dec?.tie_break_reason || null,
        replacementForEntryId: dec?.replacement_for_entry_id || null,
        attendanceConfirmedAt: dec?.attendance_confirmed_at || null,
        attendanceDeclinedAt: dec?.attendance_declined_at || null,
      };
    });
  }

  async getOverviewCounts(user: AuthenticatedUser): Promise<DeskOverviewCounts> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can access full overview metrics.");
    }
    const client = this.userClient(user.accessToken);
    const [{ count: registeredTeams }, { data: allEntries }, reviewEntries] = await Promise.all([
      client
        .from("teams")
        .select("id", { count: "exact", head: true })
        .eq("competition_id", this.config.competitionId),
      client
        .from("entries")
        .select("state")
        .eq("competition_id", this.config.competitionId),
      this.listReviewEntries(user),
    ]);

    const states = (allEntries || []).map((r: any) => r.state);
    return {
      registeredTeams: registeredTeams || 0,
      drafts: states.filter((s) => s === "Draft").length,
      submitted: states.filter((s) => s !== "Draft").length,
      unassigned: reviewEntries.filter((e) => (e.assignedCount || 0) === 0).length,
      incomplete: reviewEntries.filter((e) => e.incomplete || e.zeroReviews).length,
      fullyScored: reviewEntries.filter((e) => e.eligibleForRanking).length,
      selected: states.filter((s) => ["Shortlisted", "Attendance confirmed"].includes(s)).length,
      declined: states.filter((s) => s === "Attendance declined").length,
      confirmed: states.filter((s) => s === "Attendance confirmed").length,
    };
  }

  async listJurors(user: AuthenticatedUser): Promise<StaffJuror[]> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can view staff jurors.");
    }
    const client = this.userClient(user.accessToken);
    const { data, error } = await client
      .from("profiles")
      .select("id, email, name")
      .eq("role", "juror")
      .order("email");
    if (error) throw new ApiError(500, "JUROR_LIST_FAILED", "Could not load jurors.");
    return (data || []).map((p: any) => ({ id: p.id, email: p.email, name: p.name || "" }));
  }

  async assignJurors(
    user: AuthenticatedUser,
    entryPublicCode: string,
    jurorIds: string[],
  ): Promise<AdminEntry> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can manage juror assignments.");
    }
    const privileged = this.requirePrivilegedClient();
    const { data: entry } = await privileged
      .from("entries")
      .select("id, state")
      .eq("public_code", entryPublicCode)
      .maybeSingle();

    if (!entry || entry.state === "Draft") {
      throw new ApiError(404, "NOT_FOUND", "Submitted entry not found.");
    }

    const uniqueIds = Array.from(new Set(jurorIds.filter(Boolean)));
    if (uniqueIds.length > 0) {
      const { data: validJurors } = await privileged
        .from("profiles")
        .select("id")
        .eq("role", "juror")
        .in("id", uniqueIds);
      if ((validJurors || []).length !== uniqueIds.length) {
        throw new ApiError(400, "VALIDATION_ERROR", "One or more selected reviewers are not jurors.");
      }
    }

    await privileged.from("assignments").delete().eq("entry_id", entry.id);
    if (uniqueIds.length > 0) {
      await privileged.from("assignments").insert(
        uniqueIds.map((jurorId) => ({
          entry_id: entry.id,
          juror_id: jurorId,
          assigned_by: user.id,
        })),
      );
    }

    await privileged.from("audit_logs").insert({
      actor_id: user.id,
      action: "assign_jurors",
      target_type: "entry",
      target_id: entry.id,
      metadata: { publicCode: entryPublicCode, jurorIds: uniqueIds },
    });

    const list = await this.listReviewEntries(user);
    const updated = list.find((e) => e.id === entryPublicCode);
    if (!updated) throw new ApiError(404, "NOT_FOUND", "Updated entry could not be reloaded.");
    return updated;
  }

  async getRankingPreview(user: AuthenticatedUser): Promise<RankingPreview> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can access rankings.");
    }
    const [settings, entries] = await Promise.all([
      this.getSettings(),
      this.listReviewEntries(user),
    ]);

    const confirmedCount = entries.filter((e) => e.status === "Attendance confirmed").length;
    const shortlistedCount = entries.filter((e) => e.status === "Shortlisted").length;
    const declinedCount = entries.filter((e) => e.status === "Attendance declined").length;
    const remainingCapacity = Math.max(0, settings.finalistCap - (confirmedCount + shortlistedCount));
    const ranked = rankEntries(entries, settings.finalistCap);

    return {
      finalistCap: settings.finalistCap,
      remainingCapacity,
      confirmedCount,
      shortlistedCount,
      declinedCount,
      hasCutoffTie: ranked.some((r) => r.isCutoffTie),
      incompleteEntries: entries
        .filter((e) => e.incomplete)
        .map((e) => ({
          entryId: e.id,
          team: e.team,
          reviewsCount: e.reviewsCount || 0,
          assignedCount: e.assignedCount || 0,
        })),
      zeroReviewEntries: entries
        .filter((e) => e.zeroReviews)
        .map((e) => ({ entryId: e.id, team: e.team })),
      ranked,
    };
  }

  async saveReview(
    user: AuthenticatedUser,
    entryPublicCode: string,
    review: ReviewScores,
  ): Promise<AdminEntry> {
    if (user.role !== "juror" && user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Staff permissions required.");
    }

    const client = this.userClient(user.accessToken);
    const { data: entry, error: entryErr } = await client
      .from("entries")
      .select("id")
      .eq("public_code", entryPublicCode)
      .maybeSingle();

    if (entryErr || !entry) {
      throw new ApiError(403, "FORBIDDEN", "Entry not found or not assigned to you.");
    }

    const { error } = await client.from("reviews").upsert(
      {
        entry_id: entry.id,
        juror_id: user.id,
        clarity: review.Clarity,
        originality: review.Originality,
        feasibility: review.Feasibility,
        impact: review.Impact,
        private_notes: review.notes || "",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "entry_id,juror_id" },
    );
    if (error) {
      throw new ApiError(403, "FORBIDDEN", "You are not permitted to score this entry.");
    }

    const list = await this.listReviewEntries(user);
    const updated = list.find((x) => x.id === entryPublicCode);
    if (!updated) throw new ApiError(404, "NOT_FOUND", "Updated entry could not be loaded.");
    return updated;
  }

  async publishDecision(
    user: AuthenticatedUser,
    entryPublicCode: string,
    decision: "Shortlisted" | "Not selected",
    tieBreakReason?: string,
  ): Promise<AdminEntry> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can publish decisions.");
    }

    const privileged = this.requirePrivilegedClient();
    const { data: entry, error: lookupErr } = await privileged
      .from("entries")
      .select("id")
      .eq("public_code", entryPublicCode)
      .maybeSingle();

    if (lookupErr || !entry) {
      throw new ApiError(404, "NOT_FOUND", "Entry not found.");
    }

    const { error: rpcErr } = await privileged.rpc("publish_entry_decision", {
      p_entry_id: entry.id,
      p_decision: decision,
      p_actor_id: user.id,
    });
    if (rpcErr) throw mapRpcError(rpcErr);

    if (tieBreakReason?.trim()) {
      await privileged
        .from("decisions")
        .update({ tie_break_reason: tieBreakReason.trim() })
        .eq("entry_id", entry.id);
    }

    const list = await this.listReviewEntries(user);
    const updated = list.find((x) => x.id === entryPublicCode);
    if (!updated) throw new ApiError(404, "NOT_FOUND", "Published entry could not be loaded.");
    return updated;
  }

  async publishShortlistBatch(
    user: AuthenticatedUser,
    input: PublishBatchInput,
  ): Promise<PublishBatchResult> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can publish shortlist batches.");
    }
    const privileged = this.requirePrivilegedClient();
    const ranking = await this.getRankingPreview(user);

    const decisionIds = input.decisions.map((d) => d.entryId);
    const { data: entryRows } = await privileged
      .from("entries")
      .select("id, public_code")
      .in("public_code", decisionIds);
    const idMap = new Map<string, string>((entryRows || []).map((r: any) => [r.public_code, r.id]));

    const rankedMap = new Map(ranking.ranked.map((r) => [r.entryId, r]));
    const resolvedDecisions = input.decisions.map((item) => {
      const uuid = idMap.get(item.entryId);
      if (!uuid) {
        throw new ApiError(404, "NOT_FOUND", `Entry ${item.entryId} not found.`);
      }
      const rankRow = rankedMap.get(item.entryId);
      if (rankRow?.isCutoffTie && !item.tieBreakReason?.trim()) {
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          `Provide a tie-break reason for tied cutoff entry ${item.entryId}.`,
        );
      }
      return {
        entryId: uuid,
        decision: item.decision,
        tieBreakReason: item.tieBreakReason?.trim() || null,
      };
    });

    const { data, error } = await privileged.rpc("publish_shortlist_batch", {
      p_competition_id: this.config.competitionId,
      p_actor_id: user.id,
      p_idempotency_key: input.idempotencyKey,
      p_decisions: resolvedDecisions,
    });
    if (error) throw mapRpcError(error);
    return data as PublishBatchResult;
  }

  async updateFinalist(
    user: AuthenticatedUser,
    entryPublicCode: string,
    input: FinalistUpdateInput,
  ): Promise<AdminEntry> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can manage finalists.");
    }
    const privileged = this.requirePrivilegedClient();
    const { data: entry } = await privileged
      .from("entries")
      .select("id, state")
      .eq("public_code", entryPublicCode)
      .maybeSingle();
    if (!entry) throw new ApiError(404, "NOT_FOUND", "Entry not found.");

    if (input.prizeRank != null && entry.state !== "Attendance confirmed") {
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Only attendance-confirmed finalists are eligible for prize ranks.",
      );
    }

    const patch: Record<string, unknown> = { competition_id: this.config.competitionId };
    if (input.stallCode !== undefined) patch.stall_code = input.stallCode?.trim() || null;
    if (input.pitchSlot !== undefined) patch.pitch_slot = input.pitchSlot?.trim() || null;
    if (input.prizeRank !== undefined) patch.prize_rank = input.prizeRank;
    if (input.replacementForEntryId !== undefined) {
      patch.replacement_for_entry_id = input.replacementForEntryId || null;
    }

    const { error } = await privileged
      .from("decisions")
      .update(patch)
      .eq("entry_id", entry.id);
    if (error) {
      if (error.code === "23505") {
        throw new ApiError(409, "CONFLICT", "Stall, pitch slot, or prize rank is already assigned.");
      }
      throw new ApiError(500, "FINALIST_UPDATE_FAILED", error.message);
    }

    await privileged.from("audit_logs").insert({
      actor_id: user.id,
      action: "update_finalist",
      target_type: "entry",
      target_id: entry.id,
      metadata: { ...patch, reason: input.reason || null },
    });

    const list = await this.listReviewEntries(user);
    const updated = list.find((e) => e.id === entryPublicCode);
    if (!updated) throw new ApiError(404, "NOT_FOUND", "Updated finalist not found.");
    return updated;
  }

  async releaseWinners(user: AuthenticatedUser, idempotencyKey: string) {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can release winners.");
    }
    const privileged = this.requirePrivilegedClient();
    const { data, error } = await privileged.rpc("release_winners_batch", {
      p_competition_id: this.config.competitionId,
      p_actor_id: user.id,
      p_idempotency_key: idempotencyKey,
    });
    if (error) throw mapRpcError(error);
    return data as { replayed: boolean; batchId: string; publishedAt: string };
  }

  async listTeams(user: AuthenticatedUser): Promise<TeamDirectoryItem[]> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can access the team directory.");
    }
    const client = this.userClient(user.accessToken);
    const { data: teams, error } = await client
      .from("teams")
      .select("id, team_name, category, institution, city, lead_id")
      .eq("competition_id", this.config.competitionId)
      .order("created_at", { ascending: false });
    if (error) throw new ApiError(500, "TEAM_LIST_FAILED", "Could not load teams.");
    if (!teams || teams.length === 0) return [];

    const teamIds = teams.map((t: any) => t.id);
    const leadIds = teams.map((t: any) => t.lead_id);
    const [{ data: profiles }, { data: entries }, { data: members }, { data: invites }] =
      await Promise.all([
        client.from("profiles").select("id, name, email").in("id", leadIds),
        client
          .from("entries")
          .select("team_id, public_code, state, submitted_at, submitted_lead_snapshot")
          .in("team_id", teamIds),
        client.from("team_members").select("team_id, profile_id").in("team_id", teamIds),
        client.from("team_invitations").select("team_id, status").in("team_id", teamIds),
      ]);

    const profileMap = new Map<string, any>((profiles || []).map((p: any) => [p.id, p]));
    const entryMap = new Map<string, any>((entries || []).map((e: any) => [e.team_id, e]));

    return teams.map((t: any): TeamDirectoryItem => {
      const lead = profileMap.get(t.lead_id);
      const entry = entryMap.get(t.id);
      const snap = entry?.submitted_lead_snapshot;
      const teamMembers = (members || []).filter((m: any) => m.team_id === t.id);
      const pendingInvites = (invites || []).filter(
        (i: any) => i.team_id === t.id && i.status === "pending",
      );
      return {
        teamId: t.id,
        entryId: entry?.public_code || null,
        teamName: t.team_name,
        leadName: snap?.name || lead?.name || "",
        leadEmail: snap?.email || lead?.email || "",
        category: (snap?.category || t.category || "School") as EntryCategory,
        institution: snap?.institution || t.institution || "",
        city: snap?.city || t.city || "",
        status: (entry?.state || "Draft") as EntryStatus,
        verifiedMembersCount: 1 + teamMembers.filter((m: any) => m.profile_id).length,
        pendingInvitesCount: pendingInvites.length,
        unresolvedMembersCount: teamMembers.filter((m: any) => !m.profile_id).length,
        submittedAt: entry?.submitted_at || null,
      };
    });
  }

  async updateTeamMetadata(
    user: AuthenticatedUser,
    teamId: string,
    input: TeamMetadataUpdateInput,
  ): Promise<TeamDirectoryItem> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can update team metadata.");
    }
    if (!input.reason?.trim()) {
      throw new ApiError(400, "VALIDATION_ERROR", "A reason is required for audited edits.");
    }
    const privileged = this.requirePrivilegedClient();
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.teamName !== undefined) patch.team_name = input.teamName.trim();
    if (input.category !== undefined) patch.category = input.category;
    if (input.institution !== undefined) patch.institution = input.institution.trim();
    if (input.city !== undefined) patch.city = input.city.trim();

    const { error } = await privileged.from("teams").update(patch).eq("id", teamId);
    if (error) throw new ApiError(500, "TEAM_UPDATE_FAILED", "Could not update team metadata.");

    await privileged.from("audit_logs").insert({
      actor_id: user.id,
      action: "update_team_metadata",
      target_type: "team",
      target_id: teamId,
      metadata: { patch, reason: input.reason.trim() },
    });

    const list = await this.listTeams(user);
    const updated = list.find((t) => t.teamId === teamId);
    if (!updated) throw new ApiError(404, "NOT_FOUND", "Team not found.");
    return updated;
  }

  async recordExportAudit(user: AuthenticatedUser, kind: string, rowCount: number): Promise<void> {
    if (!this.serviceClient) return;
    await this.serviceClient.from("audit_logs").insert({
      actor_id: user.id,
      action: `export_csv_${kind}`,
      target_type: "competition",
      target_id: this.config.competitionId,
      metadata: { kind, rowCount },
    });
  }

  async submitEnquiry(input: { email: string; message: string }): Promise<EnquiryAck> {
    const id = randomUUID();
    const receivedAt = new Date().toISOString();
    const { error } = await this.anonClient.from("enquiries").insert({
      id,
      email: input.email.trim(),
      message: input.message.trim(),
      status: "new",
    });
    if (error) throw new ApiError(500, "ENQUIRY_FAILED", "Could not save enquiry.");
    return { ok: true, id, receivedAt };
  }

  async listEnquiries(user: AuthenticatedUser): Promise<Enquiry[]> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can view enquiries.");
    }
    const client = this.userClient(user.accessToken);
    const { data, error } = await client
      .from("enquiries")
      .select("id, email, message, created_at, status")
      .order("created_at", { ascending: false });
    if (error) throw new ApiError(500, "ENQUIRY_LIST_FAILED", "Could not load enquiries.");
    return (data || []).map((row: any) => ({
      id: row.id,
      email: row.email,
      message: row.message,
      createdAt: row.created_at,
      status: row.status as EnquiryStatus,
    }));
  }

  async updateEnquiryStatus(
    user: AuthenticatedUser,
    id: string,
    status: EnquiryStatus,
  ): Promise<Enquiry> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can update enquiries.");
    }
    const client = this.userClient(user.accessToken);
    const { data, error } = await client
      .from("enquiries")
      .update({ status })
      .eq("id", id)
      .select("id, email, message, created_at, status")
      .single();
    if (error || !data) throw new ApiError(404, "NOT_FOUND", "Enquiry not found.");

    if (this.serviceClient) {
      await this.serviceClient.from("audit_logs").insert({
        actor_id: user.id,
        action: "update_enquiry_status",
        target_type: "enquiry",
        target_id: id,
        metadata: { status },
      });
    }

    return {
      id: data.id,
      email: data.email,
      message: data.message,
      createdAt: data.created_at,
      status: data.status as EnquiryStatus,
    };
  }
}
