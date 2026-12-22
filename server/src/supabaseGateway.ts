import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ServerConfig } from "./config.js";
import { ApiError } from "./errors.js";
import type {
  AdminEntry,
  AuthenticatedUser,
  CompetitionSettings,
  DataGateway,
  DeckRecord,
  DownloadAuthorization,
  Enquiry,
  EntryCategory,
  EntryStatus,
  ReviewScores,
  StudentEntry,
  UploadAuthorization,
  UserRole,
} from "./types.js";

const ALLOWED_DECK_MIME = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

function normalizeRole(role: unknown): UserRole {
  if (role === "organiser" || role === "juror" || role === "student") {
    return role;
  }
  return "student";
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "deck.pdf";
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
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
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
      // Safe fallback if auth trigger has not yet flushed; strictly defaults to 'student'.
      await this.serviceClient.from("profiles").upsert(
        {
          id: data.user.id,
          email: data.user.email.toLowerCase(),
          role: "student",
        },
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

  async getSettings(): Promise<CompetitionSettings> {
    const { data, error } = await this.anonClient
      .from("competitions")
      .select("id, manual_close, finalist_cap, max_deck_bytes")
      .eq("id", this.config.competitionId)
      .single();

    if (error || !data) {
      throw new ApiError(500, "SETTINGS_ERROR", "Could not load competition settings.");
    }

    return {
      id: data.id,
      closed: Boolean(data.manual_close),
      finalistCap: data.finalist_cap,
      maxDeckBytes: data.max_deck_bytes,
    };
  }

  async setSubmissionsClosed(
    user: AuthenticatedUser,
    closed: boolean,
  ): Promise<CompetitionSettings> {
    if (user.role !== "organiser") {
      throw new ApiError(403, "FORBIDDEN", "Only organisers can update submission status.");
    }

    const client = this.userClient(user.accessToken);
    const { data, error } = await client
      .from("competitions")
      .update({ manual_close: closed, updated_at: new Date().toISOString() })
      .eq("id", this.config.competitionId)
      .select("id, manual_close, finalist_cap, max_deck_bytes")
      .single();

    if (error || !data) {
      throw new ApiError(500, "SETTINGS_UPDATE_FAILED", "Could not update competition settings.");
    }

    if (this.serviceClient) {
      await this.serviceClient.from("audit_logs").insert({
        actor_id: user.id,
        action: closed ? "close_submissions" : "open_submissions",
        target_type: "competition",
        target_id: this.config.competitionId,
        metadata: { closed },
      });
    }

    return {
      id: data.id,
      closed: Boolean(data.manual_close),
      finalistCap: data.finalist_cap,
      maxDeckBytes: data.max_deck_bytes,
    };
  }

  private mapStudentEntry(
    team: Record<string, any>,
    entry: Record<string, any>,
    members: string[],
    deck: Record<string, any> | null,
    decision: Record<string, any> | null,
  ): StudentEntry {
    return {
      id: entry.public_code,
      email: team.lead_email || "",
      status: entry.state as EntryStatus,
      category: (team.category || "School") as EntryCategory,
      team: team.team_name || "",
      lead: team.lead_name || "",
      institution: team.institution || "",
      city: team.city || "",
      members: members.join(", "),
      title: entry.title || "",
      problem: entry.problem || "",
      solution: entry.solution || "",
      link: entry.prototype_url || "",
      fileId: deck?.id || entry.deck_id || "",
      file: deck?.file_name || "",
      submitted: entry.submitted_at || null,
      attendanceConfirmedAt: decision?.attendance_confirmed_at || null,
      version: entry.version,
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
      client.from("team_members").select("member_name").eq("team_id", team.id).order("created_at"),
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
      .select("attendance_confirmed_at")
      .eq("entry_id", entry.id)
      .maybeSingle();

    const members = (membersRows || []).map((m: { member_name: string }) => m.member_name);
    return this.mapStudentEntry(
      { ...team, lead_name: profile?.name || "", lead_email: profile?.email || user.email },
      entry,
      members,
      deck,
      decision,
    );
  }

  private async upsertTeamAndDraft(
    user: AuthenticatedUser,
    draft: Partial<StudentEntry>,
    targetState: "Draft" | "Submitted",
  ): Promise<StudentEntry> {
    const client = this.userClient(user.accessToken);
    const teammates = String(draft.members || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (teammates.length > 3) {
      throw new ApiError(400, "VALIDATION_ERROR", "Add up to three teammates.");
    }

    const { data: existingTeam } = await client
      .from("teams")
      .select("id")
      .eq("competition_id", this.config.competitionId)
      .eq("lead_id", user.id)
      .maybeSingle();

    if (existingTeam) {
      const { data: existingEntry } = await client
        .from("entries")
        .select("id, state, version")
        .eq("team_id", existingTeam.id)
        .maybeSingle();
      if (existingEntry && existingEntry.state !== "Draft") {
        throw new ApiError(409, "CONFLICT", "Your entry is already submitted and locked.");
      }
    }

    await client
      .from("profiles")
      .update({
        name: String(draft.lead || "").trim(),
        institution: String(draft.institution || "").trim(),
        city: String(draft.city || "").trim(),
        education_level: draft.category === "College" ? "College" : "School",
      })
      .eq("id", user.id);

    const { data: team, error: teamErr } = await client
      .from("teams")
      .upsert(
        {
          competition_id: this.config.competitionId,
          lead_id: user.id,
          team_name: String(draft.team || "").trim(),
          category: draft.category === "College" ? "College" : "School",
          institution: String(draft.institution || "").trim(),
          city: String(draft.city || "").trim(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "competition_id,lead_id" },
      )
      .select("*")
      .single();

    if (teamErr || !team) {
      throw new ApiError(500, "DRAFT_SAVE_FAILED", "Could not save team details.");
    }

    await client.from("team_members").delete().eq("team_id", team.id);
    if (teammates.length > 0) {
      await client.from("team_members").insert(
        teammates.map((name) => ({
          competition_id: this.config.competitionId,
          team_id: team.id,
          member_name: name,
        })),
      );
    }

    const { data: currentEntry } = await client
      .from("entries")
      .select("*")
      .eq("team_id", team.id)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const publicCode =
      currentEntry?.public_code ||
      (draft.id && /^SX-[A-Z0-9]+$/.test(draft.id) ? draft.id : `SX-${randomUUID().slice(0, 8).toUpperCase()}`);

    const entryPayload = {
      public_code: publicCode,
      competition_id: this.config.competitionId,
      team_id: team.id,
      title: String(draft.title || "").trim(),
      problem: String(draft.problem || "").trim(),
      solution: String(draft.solution || "").trim(),
      prototype_url: String(draft.link || "").trim(),
      deck_id: draft.fileId || currentEntry?.deck_id || null,
      state: targetState,
      version: (currentEntry?.version || 0) + 1,
      submitted_at: targetState === "Submitted" ? nowIso : null,
      terms_version: targetState === "Submitted" ? "2027-v1" : currentEntry?.terms_version || null,
      consent_at: targetState === "Submitted" ? nowIso : currentEntry?.consent_at || null,
      updated_at: nowIso,
    };

    const { data: savedEntry, error: entryErr } = currentEntry
      ? await client.from("entries").update(entryPayload).eq("id", currentEntry.id).select("*").single()
      : await client.from("entries").insert(entryPayload).select("*").single();

    if (entryErr || !savedEntry) {
      throw new ApiError(500, "DRAFT_SAVE_FAILED", "Could not save entry.");
    }

    const loaded = await this.getMyEntry(user);
    if (!loaded) {
      throw new ApiError(500, "ENTRY_LOAD_FAILED", "Could not reload saved entry.");
    }
    return loaded;
  }

  async saveDraft(user: AuthenticatedUser, draft: Partial<StudentEntry>): Promise<StudentEntry> {
    return this.upsertTeamAndDraft(user, draft, "Draft");
  }

  async submitEntry(user: AuthenticatedUser, draft: Partial<StudentEntry>): Promise<StudentEntry> {
    const settings = await this.getSettings();
    if (settings.closed) {
      throw new ApiError(409, "SUBMISSIONS_CLOSED", "Submissions have closed.");
    }
    if (!draft.fileId) {
      throw new ApiError(400, "VALIDATION_ERROR", "Select a deck first.");
    }
    return this.upsertTeamAndDraft(user, draft, "Submitted");
  }

  async confirmAttendance(user: AuthenticatedUser): Promise<StudentEntry> {
    const current = await this.getMyEntry(user);
    if (!current) {
      throw new ApiError(404, "NOT_FOUND", "Entry not found.");
    }
    if (current.status !== "Shortlisted") {
      throw new ApiError(409, "CONFLICT", "Attendance can only be confirmed for shortlisted entries.");
    }

    const privileged = this.requirePrivilegedClient();
    const nowIso = new Date().toISOString();
    const { data: entryRow } = await privileged
      .from("entries")
      .update({ state: "Attendance confirmed", updated_at: nowIso })
      .eq("public_code", current.id)
      .select("id")
      .single();

    if (!entryRow) {
      throw new ApiError(500, "ATTENDANCE_FAILED", "Could not confirm attendance.");
    }

    await privileged
      .from("decisions")
      .update({
        attendance_status: "confirmed",
        attendance_confirmed_at: nowIso,
      })
      .eq("entry_id", entryRow.id);

    const updated = await this.getMyEntry(user);
    if (!updated) {
      throw new ApiError(500, "ENTRY_LOAD_FAILED", "Could not reload entry.");
    }
    return updated;
  }

  async authorizeDeckUpload(
    user: AuthenticatedUser,
    input: { fileName: string; mimeType: string; sizeBytes: number },
  ): Promise<UploadAuthorization> {
    if (!/\.(pdf|pptx)$/i.test(input.fileName) || input.sizeBytes <= 0 || input.sizeBytes > 20 * 1024 * 1024) {
      throw new ApiError(400, "VALIDATION_ERROR", "Choose a non-empty PDF or PPTX up to 20 MB.");
    }
    if (input.mimeType && !ALLOWED_DECK_MIME.has(input.mimeType)) {
      throw new ApiError(400, "VALIDATION_ERROR", "Unsupported presentation file type.");
    }

    const safeName = sanitizeFilename(input.fileName);
    const objectPath = `${user.id}/${randomUUID()}-${safeName}`;
    const client = this.userClient(user.accessToken);
    const { data, error } = await client.storage.from("decks").createSignedUploadUrl(objectPath);

    if (error || !data) {
      throw new ApiError(500, "STORAGE_ERROR", "Could not prepare deck upload.");
    }

    return {
      objectPath,
      signedUrl: data.signedUrl,
      token: data.token,
    };
  }

  async confirmDeckUpload(
    user: AuthenticatedUser,
    input: { objectPath: string; fileName: string; mimeType: string; sizeBytes: number },
  ): Promise<DeckRecord> {
    if (!input.objectPath.startsWith(`${user.id}/`)) {
      throw new ApiError(403, "FORBIDDEN", "Invalid deck storage path.");
    }
    const client = this.userClient(user.accessToken);
    const { data, error } = await client
      .from("decks")
      .insert({
        owner_id: user.id,
        object_path: input.objectPath,
        file_name: input.fileName,
        mime_type: input.mimeType || "application/octet-stream",
        size_bytes: input.sizeBytes,
        scan_result: "clean",
      })
      .select("id, file_name, mime_type, size_bytes")
      .single();

    if (error || !data) {
      throw new ApiError(500, "STORAGE_ERROR", "Could not register uploaded deck.");
    }

    return {
      fileId: data.id,
      fileName: data.file_name,
      mimeType: data.mime_type,
      sizeBytes: data.size_bytes,
    };
  }

  async getDeckDownloadUrl(user: AuthenticatedUser, fileId: string): Promise<DownloadAuthorization> {
    const client = this.userClient(user.accessToken);
    const { data: deck, error } = await client
      .from("decks")
      .select("id, object_path, file_name")
      .eq("id", fileId)
      .maybeSingle();

    if (error || !deck) {
      throw new ApiError(403, "FORBIDDEN", "Deck unavailable or access denied.");
    }

    const { data: signed, error: signErr } = await client.storage
      .from("decks")
      .createSignedUrl(deck.object_path, 60, { download: deck.file_name });

    if (signErr || !signed) {
      throw new ApiError(500, "STORAGE_ERROR", "Could not generate deck download link.");
    }

    return {
      signedUrl: signed.signedUrl,
      fileName: deck.file_name,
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
        "id, public_code, title, problem, solution, prototype_url, deck_id, state, submitted_at, version, teams!inner(id, lead_id, team_name, category, institution, city)",
      )
      .neq("state", "Draft")
      .order("submitted_at", { ascending: false });

    if (error) {
      throw new ApiError(500, "REVIEW_LIST_FAILED", "Could not load submissions.");
    }

    const entryIds = (entries || []).map((e: any) => e.id);
    if (entryIds.length === 0) return [];

    const [{ data: reviews }, { data: decks }, { data: members }] = await Promise.all([
      client.from("reviews").select("*").in("entry_id", entryIds),
      client
        .from("decks")
        .select("id, file_name")
        .in(
          "id",
          (entries || []).map((e: any) => e.deck_id).filter(Boolean),
        ),
      client
        .from("team_members")
        .select("team_id, member_name")
        .in(
          "team_id",
          (entries || []).map((e: any) => e.teams.id),
        ),
    ]);

    const deckMap = new Map<string, string>(
      (decks || []).map((d: any) => [d.id, d.file_name]),
    );
    const memberMap = new Map<string, string[]>();
    for (const m of members || []) {
      const list = memberMap.get(m.team_id) || [];
      list.push(m.member_name);
      memberMap.set(m.team_id, list);
    }

    return (entries || []).map((row: any): AdminEntry => {
      const entryReviews = (reviews || []).filter((r: any) => r.entry_id === row.id);
      const myOrLatestReview =
        entryReviews.find((r: any) => r.juror_id === user.id) || entryReviews[0] || null;

      const meanScore =
        entryReviews.length > 0
          ? Math.round(
              entryReviews.reduce((sum: number, r: any) => sum + Number(r.total_score || 0), 0) /
                entryReviews.length,
            )
          : null;

      return {
        id: row.public_code,
        email: "",
        status: row.state as EntryStatus,
        category: (row.teams.category || "School") as EntryCategory,
        team: row.teams.team_name || "",
        lead: "",
        institution: row.teams.institution || "",
        city: row.teams.city || "",
        members: (memberMap.get(row.teams.id) || []).join(", "),
        title: row.title || "",
        problem: row.problem || "",
        solution: row.solution || "",
        link: row.prototype_url || "",
        fileId: row.deck_id || "",
        file: row.deck_id ? deckMap.get(row.deck_id) || "deck" : "",
        submitted: row.submitted_at || null,
        version: row.version,
        review: myOrLatestReview
          ? {
              Clarity: myOrLatestReview.clarity,
              Originality: myOrLatestReview.originality,
              Feasibility: myOrLatestReview.feasibility,
              Impact: myOrLatestReview.impact,
              notes: myOrLatestReview.private_notes || "",
            }
          : null,
        score: meanScore,
      };
    });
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
    if (!updated) {
      throw new ApiError(404, "NOT_FOUND", "Updated entry could not be loaded.");
    }
    return updated;
  }

  async publishDecision(
    user: AuthenticatedUser,
    entryPublicCode: string,
    decision: "Shortlisted" | "Not selected",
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

    if (rpcErr) {
      if (rpcErr.message.includes("100 finalist places filled")) {
        throw new ApiError(409, "CAPACITY_REACHED", "100 finalist places filled.");
      }
      throw new ApiError(400, "DECISION_FAILED", rpcErr.message);
    }

    const list = await this.listReviewEntries(user);
    const updated = list.find((x) => x.id === entryPublicCode);
    if (!updated) {
      throw new ApiError(404, "NOT_FOUND", "Published entry could not be loaded.");
    }
    return updated;
  }

  async submitEnquiry(input: { email: string; message: string }): Promise<Enquiry> {
    const { data, error } = await this.anonClient
      .from("enquiries")
      .insert({
        email: input.email.trim(),
        message: input.message.trim(),
        status: "new",
      })
      .select("id, email, message, created_at, status")
      .single();

    if (error || !data) {
      throw new ApiError(500, "ENQUIRY_FAILED", "Could not save enquiry.");
    }

    return {
      id: data.id,
      email: data.email,
      message: data.message,
      createdAt: data.created_at,
      status: data.status,
    };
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

    if (error) {
      throw new ApiError(500, "ENQUIRY_LIST_FAILED", "Could not load enquiries.");
    }

    return (data || []).map((row: any) => ({
      id: row.id,
      email: row.email,
      message: row.message,
      createdAt: row.created_at,
      status: row.status,
    }));
  }
}
