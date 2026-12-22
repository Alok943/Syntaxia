/**
 * @fileoverview Live service adapter connecting Supabase Auth (Email OTP),
 * Supabase Storage (signed uploads), and the Render Express API.
 */

import { createClient } from "@supabase/supabase-js";
import {
  ServiceError,
  stripPrivateReviewData,
  validateDeckFile,
} from "./types.js";

const RESEND_COOLDOWN_MS = 60_000;
const OTP_TTL_MS = 300_000;

/**
 * @param {number} status
 * @param {string} code
 * @param {string} message
 * @returns {ServiceError}
 */
function mapHttpError(status, code, message) {
  if (status === 401) return new ServiceError("UNAUTHORIZED", message, false);
  if (status === 403) return new ServiceError("FORBIDDEN", message, false);
  if (status === 404) return new ServiceError("NOT_FOUND", message, false);
  if (status === 409) {
    if (code === "CAPACITY_REACHED") return new ServiceError("CAPACITY_REACHED", message, false);
    if (code === "SUBMISSIONS_CLOSED") return new ServiceError("SUBMISSIONS_CLOSED", message, false);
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
  const supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  /** @type {Set<(session: import("./types.js").SessionUser | null) => void>} */
  const authListeners = new Set();
  /** @type {Map<string, number>} */
  const lastOtpSentAt = new Map();

  async function getAccessToken() {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.access_token) {
      throw new ServiceError("UNAUTHORIZED", "Please sign in to continue.", false);
    }
    return data.session.access_token;
  }

  /**
   * @template T
   * @param {string} path
   * @param {RequestInit & { auth?: boolean }} [options]
   * @returns {Promise<T>}
   */
  async function apiRequest(path, options = {}) {
    const { auth: requireAuth = true, headers: extraHeaders, ...rest } = options;
    /** @type {Record<string, string>} */
    const headers = {
      "Content-Type": "application/json",
      ...(/** @type {Record<string, string>} */ (extraHeaders || {})),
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

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw mapHttpError(
        response.status,
        String(payload?.code || ""),
        String(payload?.error || "Request failed."),
      );
    }
    return /** @type {T} */ (payload);
  }

  async function resolveSessionUser() {
    const { data } = await supabase.auth.getSession();
    if (!data.session?.access_token) return null;
    try {
      const me = await apiRequest("/me", { method: "GET" });
      return {
        userId: me.userId,
        email: me.email,
        role: me.role,
      };
    } catch (err) {
      if (err instanceof ServiceError && err.code === "UNAUTHORIZED") {
        await supabase.auth.signOut().catch(() => {});
        return null;
      }
      throw err;
    }
  }

  supabase.auth.onAuthStateChange(() => {
    resolveSessionUser()
      .then((user) => {
        for (const listener of authListeners) {
          listener(user);
        }
      })
      .catch(() => {
        for (const listener of authListeners) {
          listener(null);
        }
      });
  });

  /** @type {import("./contracts.js").AuthService} */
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

      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
        },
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

      const { data, error } = await supabase.auth.verifyOtp({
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
      if (!user) {
        throw new ServiceError("UNAUTHORIZED", "Session could not be verified.", false);
      }
      for (const listener of authListeners) {
        listener(user);
      }
      return user;
    },

    async signOut() {
      const { error } = await supabase.auth.signOut();
      if (error) {
        throw new ServiceError("UNKNOWN_ERROR", "Could not sign out cleanly.", true);
      }
      for (const listener of authListeners) {
        listener(null);
      }
    },
  };

  /** @type {import("./contracts.js").DeckStorageService} */
  const decks = {
    validateFile(file) {
      validateDeckFile(file);
    },

    async uploadDeck(file) {
      validateDeckFile(file);
      const mimeType = file.type || "application/octet-stream";
      const authz = await apiRequest("/api/decks/authorize-upload", {
        method: "POST",
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
          sizeBytes: file.size,
        }),
      });

      const { error: uploadErr } = await supabase.storage
        .from("decks")
        .uploadToSignedUrl(authz.objectPath, authz.token, file, {
          contentType: mimeType,
        });

      if (uploadErr) {
        throw new ServiceError("STORAGE_ERROR", "Could not upload presentation file.", true, uploadErr);
      }

      return apiRequest("/api/decks/confirm-upload", {
        method: "POST",
        body: JSON.stringify({
          objectPath: authz.objectPath,
          fileName: file.name,
          mimeType,
          sizeBytes: file.size,
        }),
      });
    },

    async downloadDeck(fileId, fallbackName = "deck") {
      if (!fileId) {
        throw new ServiceError("NOT_FOUND", "Deck unavailable.", false);
      }
      const { signedUrl, fileName } = await apiRequest(
        `/api/decks/${encodeURIComponent(fileId)}/download-url`,
        { method: "GET" },
      );
      const response = await fetch(signedUrl);
      if (!response.ok) {
        throw new ServiceError("STORAGE_ERROR", "Could not download presentation file.", true);
      }
      const blob = await response.blob();
      return {
        blob,
        fileName: fileName || fallbackName,
      };
    },
  };

  /** @type {import("./contracts.js").SettingsService} */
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
  };

  /** @type {import("./contracts.js").EntriesService} */
  const entries = {
    async getMyEntry() {
      const { entry } = await apiRequest("/api/student/entry", { method: "GET" });
      return entry ? stripPrivateReviewData(entry) : null;
    },

    async saveDraft(draft) {
      const saved = await apiRequest("/api/student/entry/draft", {
        method: "PUT",
        body: JSON.stringify(draft),
      });
      return stripPrivateReviewData(saved);
    },

    async submitEntry(draft) {
      const submitted = await apiRequest("/api/student/entry/submit", {
        method: "POST",
        body: JSON.stringify(draft),
      });
      return stripPrivateReviewData(submitted);
    },

    async confirmAttendance() {
      const updated = await apiRequest("/api/student/entry/attendance", {
        method: "POST",
      });
      return stripPrivateReviewData(updated);
    },

    async listReviewEntries() {
      return apiRequest("/api/review/entries", { method: "GET" });
    },

    async saveReview(entryId, review) {
      return apiRequest(`/api/review/entries/${encodeURIComponent(entryId)}/score`, {
        method: "PUT",
        body: JSON.stringify(review),
      });
    },

    async publishDecision(entryId, decision) {
      return apiRequest(`/api/review/entries/${encodeURIComponent(entryId)}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
    },
  };

  /** @type {import("./contracts.js").EnquiriesService} */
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
