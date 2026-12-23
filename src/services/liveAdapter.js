/**
 * @fileoverview Live service adapter connecting Supabase Auth (Email OTP),
 * Supabase Storage (signed uploads), and the backend API.
 */

import { createClient } from "@supabase/supabase-js";
import {
  ServiceError,
  stripPrivateReviewData,
  validateDeckFile,
} from "./types.js";

const RESEND_COOLDOWN_MS = 60_000;
const OTP_TTL_MS = 300_000;

function mapHttpError(status, code, message) {
  if (status === 401) return new ServiceError("UNAUTHORIZED", message, false);
  if (status === 403) return new ServiceError("FORBIDDEN", message, false);
  if (status === 404) return new ServiceError("NOT_FOUND", message, false);
  if (status === 409) {
    if (code === "CAPACITY_REACHED") return new ServiceError("CAPACITY_REACHED", message, false);
    if (code === "SUBMISSIONS_CLOSED") return new ServiceError("SUBMISSIONS_CLOSED", message, false);
    if (code === "SUBMISSIONS_NOT_OPEN") return new ServiceError("SUBMISSIONS_NOT_OPEN", message, false);
    if (code === "VERSION_CONFLICT") return new ServiceError("VERSION_CONFLICT", message, false);
    if (code === "MEMBERSHIP_CONFLICT") return new ServiceError("MEMBERSHIP_CONFLICT", message, false);
    if (code === "ENTRY_LOCKED") return new ServiceError("ENTRY_LOCKED", message, false);
    if (code === "INCOMPLETE_REVIEWS") return new ServiceError("INCOMPLETE_REVIEWS", message, false);
    return new ServiceError("CONFLICT", message, false);
  }
  if (status === 400) return new ServiceError("VALIDATION_ERROR", message, false);
  return new ServiceError("UNKNOWN_ERROR", message || "Request failed.", status >= 500);
}

/**
 * @param {{
 *   supabaseUrl: string,
 *   supabasePublishableKey: string,
 *   apiBaseUrl: string
 * }} config
 * @returns {import("./contracts.js").AppServices}
 */
export function createLiveServices(config) {
  const apiBase = config.apiBaseUrl.replace(/\/+$/, "");
  let client = null;

  // Created on first use. Opening the sample walkthrough must not contact Supabase or the API,
  // or refresh or sign out a stored session.
  function supabase() {
    if (client) return client;
    client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    client.auth.onAuthStateChange(() => {
      resolveSessionUser()
        .then((user) => {
          for (const listener of authListeners) listener(user);
        })
        .catch(() => {
          for (const listener of authListeners) listener(null);
        });
    });
    return client;
  }

  const authListeners = new Set();
  const lastOtpSentAt = new Map();

  async function getAccessToken() {
    const { data, error } = await supabase().auth.getSession();
    if (error || !data.session?.access_token) {
      throw new ServiceError("UNAUTHORIZED", "Please sign in to continue.", false);
    }
    return data.session.access_token;
  }

  async function apiRequest(path, options = {}) {
    const { auth: requireAuth = true, headers: extraHeaders, responseType = "json", ...rest } = options;
    const headers = {
      ...(responseType === "json" ? { "Content-Type": "application/json" } : {}),
      ...(extraHeaders || {}),
    };
    if (requireAuth) {
      headers.Authorization = `Bearer ${await getAccessToken()}`;
    }

    let response;
    try {
      response = await fetch(`${apiBase}${path}`, { ...rest, headers });
    } catch (err) {
      throw new ServiceError("UNKNOWN_ERROR", "Network error. Check your connection and retry.", true, err);
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw mapHttpError(
        response.status,
        String(payload?.code || ""),
        String(payload?.error || "Request failed."),
      );
    }
    if (responseType === "text") return response.text();
    return response.json().catch(() => ({}));
  }

  async function resolveSessionUser() {
    const { data } = await supabase().auth.getSession();
    if (!data.session?.access_token) return null;
    try {
      const me = await apiRequest("/me", { method: "GET" });
      return { userId: me.userId, email: me.email, role: me.role };
    } catch (err) {
      if (err instanceof ServiceError && err.code === "UNAUTHORIZED") {
        await supabase().auth.signOut().catch(() => {});
        return null;
      }
      throw err;
    }
  }

  const auth = {
    async getSession() {
      return resolveSessionUser();
    },
    subscribe(listener) {
      authListeners.add(listener);
      return () => authListeners.delete(listener);
    },
    async requestOtp(rawEmail) {
      const email = String(rawEmail || "").trim().toLowerCase();
      if (!email || !email.includes("@")) {
        throw new ServiceError("VALIDATION_ERROR", "Enter a valid email address.", false);
      }
      const now = Date.now();
      const prev = lastOtpSentAt.get(email) || 0;
      if (now - prev < RESEND_COOLDOWN_MS) {
        const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (now - prev)) / 1000);
        throw new ServiceError(
          "VALIDATION_ERROR",
          `Please wait ${waitSec}s before requesting another code.`,
          true,
        );
      }
      const { error } = await supabase().auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });
      if (error) {
        throw new ServiceError("VALIDATION_ERROR", error.message || "Could not send code.", true);
      }
      lastOtpSentAt.set(email, now);
      return {
        email,
        expiresAt: now + OTP_TTL_MS,
        resendAvailableAt: now + RESEND_COOLDOWN_MS,
      };
    },
    async verifyOtp(rawEmail, rawCode) {
      const email = String(rawEmail || "").trim().toLowerCase();
      const token = String(rawCode || "").trim();
      if (!/^\d{6}$/.test(token)) {
        throw new ServiceError("VALIDATION_ERROR", "Enter the 6-digit verification code.", false);
      }
      const { data, error } = await supabase().auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      if (error || !data.session) {
        throw new ServiceError(
          "VALIDATION_ERROR",
          "Invalid or expired code. Try again or request a new one.",
          false,
        );
      }
      const user = await resolveSessionUser();
      if (!user) throw new ServiceError("UNAUTHORIZED", "Session could not be verified.", false);
      for (const listener of authListeners) listener(user);
      return user;
    },
    async signOut() {
      const { error } = await supabase().auth.signOut();
      if (error) throw new ServiceError("UNKNOWN_ERROR", "Could not sign out cleanly.", true);
      for (const listener of authListeners) listener(null);
    },
  };

  async function fetchDeckBlob(fileId, fallbackName, disposition) {
    if (!fileId) throw new ServiceError("NOT_FOUND", "Deck unavailable.", false);
    const { signedUrl, fileName, mimeType } = await apiRequest(
      `/api/decks/${encodeURIComponent(fileId)}/download-url?disposition=${disposition}`,
      { method: "GET" },
    );
    const response = await fetch(signedUrl);
    if (!response.ok) {
      throw new ServiceError("STORAGE_ERROR", "Could not fetch presentation file (link may have expired).", true);
    }
    const blob = await response.blob();
    return {
      blob,
      fileName: fileName || fallbackName,
      mimeType: mimeType || blob.type || "application/octet-stream",
    };
  }

  const decks = {
    validateFile(file, maxBytes) {
      validateDeckFile(file, maxBytes);
    },
    async uploadDeck(file, onProgress) {
      validateDeckFile(file);
      const mimeType = file.type || "application/octet-stream";
      onProgress?.("Authorising upload...");
      const authz = await apiRequest("/api/decks/authorize-upload", {
        method: "POST",
        body: JSON.stringify({ fileName: file.name, mimeType, sizeBytes: file.size }),
      });
      onProgress?.("Uploading presentation...");
      const { error: uploadErr } = await supabase().storage
        .from("decks")
        .uploadToSignedUrl(authz.objectPath, authz.token, file, { contentType: mimeType });
      if (uploadErr) {
        throw new ServiceError("STORAGE_ERROR", "Could not upload presentation file.", true, uploadErr);
      }
      onProgress?.("Verifying file contents...");
      return apiRequest("/api/decks/confirm-upload", {
        method: "POST",
        body: JSON.stringify({ uploadId: authz.uploadId, objectPath: authz.objectPath }),
      });
    },
    async downloadDeck(fileId, fallbackName = "deck") {
      return fetchDeckBlob(fileId, fallbackName, "attachment");
    },
    async previewDeck(fileId, fallbackName = "deck") {
      return fetchDeckBlob(fileId, fallbackName, "inline");
    },
  };

  const settings = {
    async getSettings() {
      return apiRequest("/api/settings", { method: "GET", auth: false });
    },
    async setSubmissionsClosed(closed) {
      return apiRequest("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ closed: Boolean(closed) }),
      });
    },
    async updateSettings(patch) {
      return apiRequest("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
  };

  const entries = {
    async getMyEntry() {
      const { entry } = await apiRequest("/api/student/entry", { method: "GET" });
      return entry ? stripPrivateReviewData(entry) : null;
    },
    async saveDraft(draft) {
      const payload = { ...draft, expectedVersion: draft.expectedVersion ?? draft.version ?? 0 };
      const saved = await apiRequest("/api/student/entry/draft", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      return stripPrivateReviewData(saved);
    },
    async submitEntry(draft) {
      const payload = {
        ...draft,
        expectedVersion: draft.expectedVersion ?? draft.version ?? 0,
        termsAccepted: draft.termsAccepted === true,
        termsVersion: draft.termsVersion || "2027-v1",
        guardianConsent: draft.guardianConsent === true,
      };
      const submitted = await apiRequest("/api/student/entry/submit", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return stripPrivateReviewData(submitted);
    },
    async confirmAttendance() {
      return this.respondAttendance("confirm");
    },
    async respondAttendance(action) {
      const updated = await apiRequest("/api/student/entry/attendance", {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      return stripPrivateReviewData(updated);
    },
    async listReviewEntries() {
      return apiRequest("/api/review/entries", { method: "GET" });
    },
    async getOverviewCounts() {
      return apiRequest("/api/review/overview", { method: "GET" });
    },
    async listJurors() {
      return apiRequest("/api/staff/jurors", { method: "GET" });
    },
    async assignJurors(entryId, jurorIds) {
      return apiRequest(`/api/review/entries/${encodeURIComponent(entryId)}/assignments`, {
        method: "PUT",
        body: JSON.stringify({ jurorIds }),
      });
    },
    async getRankingPreview() {
      return apiRequest("/api/review/rankings", { method: "GET" });
    },
    async saveReview(entryId, review) {
      return apiRequest(`/api/review/entries/${encodeURIComponent(entryId)}/score`, {
        method: "PUT",
        body: JSON.stringify(review),
      });
    },
    async publishDecision(entryId, decision, tieBreakReason) {
      return apiRequest(`/api/review/entries/${encodeURIComponent(entryId)}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision, tieBreakReason }),
      });
    },
    async publishShortlistBatch(payload) {
      return apiRequest("/api/review/publish-batch", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    async updateFinalist(entryId, patch) {
      return apiRequest(`/api/review/finalists/${encodeURIComponent(entryId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async releaseWinners(idempotencyKey) {
      return apiRequest("/api/review/winners/release", {
        method: "POST",
        body: JSON.stringify({ idempotencyKey }),
      });
    },
    async getPublicWinners() {
      return apiRequest("/api/winners", { method: "GET", auth: false });
    },
    async listTeams() {
      return apiRequest("/api/admin/teams", { method: "GET" });
    },
    async updateTeamMetadata(teamId, patch) {
      return apiRequest(`/api/admin/teams/${encodeURIComponent(teamId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async listInvitations() {
      return apiRequest("/api/student/team/invitations", { method: "GET" });
    },
    async createInvitation(email) {
      return apiRequest("/api/student/team/invitations", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
    },
    async respondInvitation(token, accept) {
      return apiRequest("/api/student/team/invitations/respond", {
        method: "POST",
        body: JSON.stringify({ token, accept }),
      });
    },
    async revokeInvitation(id) {
      return apiRequest(`/api/student/team/invitations/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    },
    async exportCsv(kind) {
      const csv = await apiRequest(`/api/admin/exports/${encodeURIComponent(kind)}`, {
        method: "GET",
        responseType: "text",
      });
      return { csv, fileName: `syntaxia-${kind}.csv` };
    },
  };

  const enquiries = {
    async submitEnquiry(payload) {
      return apiRequest("/api/enquiries", {
        method: "POST",
        auth: false,
        body: JSON.stringify(payload),
      });
    },
    async listEnquiries() {
      return apiRequest("/api/enquiries", { method: "GET" });
    },
    async updateEnquiryStatus(id, status) {
      return apiRequest(`/api/enquiries/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
    },
  };

  return {
    mode: "live",
    configError: null,
    auth,
    entries,
    decks,
    settings,
    enquiries,
  };
}
