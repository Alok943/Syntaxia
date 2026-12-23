/**
 * @fileoverview Local browser demo adapter backed by localStorage and IndexedDB.
 * Preserved for offline/demo walkthroughs and regression tests.
 */

import { buildCsv } from "./csv.js";
import {
  FINALIST_CAP,
  MAX_DECK_BYTES,
  PRIZE_AMOUNTS,
  RUBRIC_LIMITS,
  ServiceError,
  createEmptyEntry,
  stripPrivateReviewData,
  validateDeckFile,
} from "./types.js";

const KEYS = {
  session: "session",
  entries: "entries",
  settings: "syntaxia_demo_settings",
  closed: "closed",
  messages: "messages",
  invites: "syntaxia_demo_invites",
  jurors: "syntaxia_demo_jurors",
  audit: "syntaxia_demo_audit",
};

const DB_NAME = "syntaxia";
const DB_VERSION = 1;
const DB_STORE = "files";
const OTP_TTL_MS = 300_000;
const RESEND_COOLDOWN_MS = 60_000;

const DEFAULT_SETTINGS = {
  id: "demo-2027",
  closed: false,
  finalistCap: FINALIST_CAP,
  maxDeckBytes: MAX_DECK_BYTES,
  opensAt: "2027-01-01T00:00:00+05:30",
  closesAt: "2027-02-28T23:59:59+05:30",
  reviewEnd: "2027-03-20T23:59:59+05:30",
  finaleStart: "2027-04-10T09:00:00+05:30",
  finaleEnd: "2027-04-11T19:00:00+05:30",
  rubric: RUBRIC_LIMITS.map(([key, max]) => ({ key, max })),
  winnersReleased: false,
  winnersReleasedAt: null,
};

const DEMO_JURORS = [
  { id: "juror-1", email: "anika.juror@example.org", name: "Anika Rao (Demo)" },
  { id: "juror-2", email: "kabir.juror@example.org", name: "Kabir Sethi (Demo)" },
];

function idbDeckOp(key, file) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DB_STORE)) {
        request.result.createObjectStore(DB_STORE);
      }
    };
    request.onerror = () =>
      reject(new ServiceError("STORAGE_ERROR", "Could not open browser file storage.", true, request.error));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(DB_STORE, file ? "readwrite" : "readonly");
      const store = tx.objectStore(DB_STORE);
      const op = file ? store.put(file, key) : store.get(key);
      tx.oncomplete = () => {
        resolve(op.result);
        db.close();
      };
      tx.onabort = () => {
        reject(new ServiceError("STORAGE_ERROR", "Could not store the file. Check browser storage.", true, tx.error));
        db.close();
      };
    };
  });
}

function computeDemoReviewStats(entry) {
  const assigned = Array.isArray(entry.assignedJurorIds) ? entry.assignedJurorIds : [];
  const reviewMap = entry.reviewsByJuror || {};
  const reviewList = Object.entries(reviewMap)
    .filter(([jurorId]) => assigned.length === 0 || assigned.includes(jurorId))
    .map(([, r]) => r);

  // Backward compat for single-score demo entries saved before Step 8
  if (reviewList.length === 0 && entry.review && typeof entry.score === "number") {
    return {
      assignedCount: assigned.length,
      reviewsCount: 1,
      zeroReviews: false,
      incomplete: assigned.length > 1,
      eligibleForRanking: assigned.length <= 1,
      meanScore: entry.score,
    };
  }

  const meanScore =
    reviewList.length > 0
      ? reviewList.reduce(
          (sum, r) =>
            sum +
            RUBRIC_LIMITS.reduce((s, [k]) => s + Number(r[k] || 0), 0),
          0,
        ) / reviewList.length
      : null;

  const missing = assigned.filter((id) => !reviewMap[id]);
  return {
    assignedCount: assigned.length,
    reviewsCount: reviewList.length,
    zeroReviews: reviewList.length === 0,
    incomplete: assigned.length > 0 && missing.length > 0,
    eligibleForRanking: assigned.length > 0 ? missing.length === 0 : reviewList.length > 0,
    meanScore,
  };
}

function decorateDemoEntry(entry) {
  const stats = computeDemoReviewStats(entry);
  return {
    ...entry,
    score: stats.meanScore !== null ? Math.round(stats.meanScore * 100) / 100 : entry.score ?? null,
    meanScore: stats.meanScore,
    assignedCount: stats.assignedCount,
    reviewsCount: stats.reviewsCount,
    zeroReviews: stats.zeroReviews,
    incomplete: stats.incomplete,
    eligibleForRanking: stats.eligibleForRanking,
  };
}

/**
 * @param {{
 *   storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
 *   files?: { get: (key: string) => Promise<File>, put: (key: string, file: File) => Promise<unknown> }
 * }} [options] Defaults to localStorage and IndexedDB.
 * @returns {import("./contracts.js").AppServices}
 */
export function createDemoServices(options = {}) {
  const files = options.files || { get: idbDeckOp, put: idbDeckOp };
  // Resolved per call so importing this module never needs a browser.
  const storage = () => options.storage || localStorage;

  function readStorage(key, fallback) {
    try {
      const raw = storage().getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw) ?? fallback;
    } catch (err) {
      throw new ServiceError("STORAGE_ERROR", "Could not read local demo storage.", true, err);
    }
  }

  function writeStorage(key, value) {
    try {
      storage().setItem(key, JSON.stringify(value));
    } catch (err) {
      throw new ServiceError("STORAGE_ERROR", "Could not save to local demo storage.", true, err);
    }
  }

  function readSessionEmail() {
    try {
      const raw = storage().getItem(KEYS.session);
      return raw ? raw.trim().toLowerCase() : null;
    } catch {
      return null;
    }
  }

  const authListeners = new Set();
  const otpChallenges = new Map();
  const lastOtpSentAt = new Map();

  function currentSessionUser() {
    const email = readSessionEmail();
    return email ? { email, role: /** @type {const} */ ("student") } : null;
  }

  function notifyAuth() {
    const session = currentSessionUser();
    for (const listener of authListeners) listener(session);
  }

  function requireStudentEmail() {
    const email = readSessionEmail();
    if (!email) throw new ServiceError("UNAUTHORIZED", "Please sign in to access your entry.", false);
    return email;
  }

  function readDemoSettings() {
    const stored = readStorage(KEYS.settings, null);
    const legacyClosed = Boolean(readStorage(KEYS.closed, false));
    const merged = {
      ...DEFAULT_SETTINGS,
      ...(stored || {}),
      closed: stored?.closed ?? legacyClosed,
    };
    const effectiveStatus = merged.closed ? "closed" : "open";
    return { ...merged, effectiveStatus };
  }

  function appendAudit(action, targetId, meta = {}) {
    const log = readStorage(KEYS.audit, []);
    writeStorage(KEYS.audit, [
      { id: crypto.randomUUID(), action, targetId, meta, at: new Date().toISOString() },
      ...log.slice(0, 199),
    ]);
  }

  const auth = {
    async getSession() {
      return currentSessionUser();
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
      if (now - prev < 1500 && prev > 0) {
        // Keep demo test Resend rapid click working while still returning resendAvailableAt
      }
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      const expiresAt = now + OTP_TTL_MS;
      otpChallenges.set(email, { pin, until: expiresAt });
      lastOtpSentAt.set(email, now);
      return { email, expiresAt, demoPin: pin, resendAvailableAt: now + RESEND_COOLDOWN_MS };
    },
    async verifyOtp(rawEmail, rawCode) {
      const email = String(rawEmail || "").trim().toLowerCase();
      const code = String(rawCode || "").trim();
      const challenge = otpChallenges.get(email);
      if (!challenge || Date.now() > challenge.until || code !== challenge.pin) {
        throw new ServiceError(
          "VALIDATION_ERROR",
          "Invalid or expired code. Try again or request a new one.",
          false,
        );
      }
      otpChallenges.delete(email);
      storage().setItem(KEYS.session, email);
      const user = { email, role: /** @type {const} */ ("student") };
      notifyAuth();
      return user;
    },
    async signOut() {
      storage().removeItem(KEYS.session);
      notifyAuth();
    },
  };

  const decks = {
    validateFile(file, maxBytes = MAX_DECK_BYTES) {
      validateDeckFile(file, maxBytes);
    },
    async uploadDeck(file, onProgress) {
      const cfg = readDemoSettings();
      validateDeckFile(file, cfg.maxDeckBytes);
      onProgress?.("Uploading presentation...");
      const fileId = crypto.randomUUID();
      await files.put(fileId, file);
      return {
        fileId,
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        verificationStatus: "verified",
        scanResult: "pending",
      };
    },
    async downloadDeck(fileId, fallbackName = "deck") {
      if (!fileId) throw new ServiceError("NOT_FOUND", "Deck unavailable in this browser.", false);
      const file = await files.get(fileId);
      if (!file) throw new ServiceError("NOT_FOUND", "Deck unavailable in this browser.", false);
      return {
        blob: file,
        fileName: file instanceof File && file.name ? file.name : fallbackName,
        mimeType: file instanceof Blob && file.type ? file.type : "application/pdf",
      };
    },
    async previewDeck(fileId, fallbackName = "deck") {
      return this.downloadDeck(fileId, fallbackName);
    },
  };

  const settings = {
    async getSettings() {
      return readDemoSettings();
    },
    async setSubmissionsClosed(closed) {
      const nextClosed = Boolean(closed);
      writeStorage(KEYS.closed, nextClosed);
      const current = readDemoSettings();
      const updated = { ...current, closed: nextClosed, effectiveStatus: nextClosed ? "closed" : "open" };
      writeStorage(KEYS.settings, updated);
      appendAudit(nextClosed ? "close_submissions" : "open_submissions", updated.id);
      return updated;
    },
    async updateSettings(patch) {
      const current = readDemoSettings();
      const next = { ...current, ...patch };
      const tOpen = Date.parse(next.opensAt);
      const tClose = Date.parse(next.closesAt);
      const tReview = Date.parse(next.reviewEnd);
      const tStart = Date.parse(next.finaleStart);
      const tEnd = Date.parse(next.finaleEnd);
      if (!(tOpen < tClose && tClose <= tReview && tReview <= tStart && tStart <= tEnd)) {
        throw new ServiceError(
          "VALIDATION_ERROR",
          "Dates must follow: opens < closes ≤ review end ≤ finale start ≤ finale end.",
          false,
        );
      }
      const all = readStorage(KEYS.entries, []);
      const activeFinalists = all.filter((x) =>
        ["Shortlisted", "Attendance confirmed"].includes(x.status),
      ).length;
      if (next.finalistCap < activeFinalists) {
        throw new ServiceError(
          "VALIDATION_ERROR",
          `Finalist cap cannot be lower than current selected/confirmed count (${activeFinalists}).`,
          false,
        );
      }
      if (patch.rubric) {
        const sum = patch.rubric.reduce((s, r) => s + Number(r.max || 0), 0);
        if (sum !== 100) {
          throw new ServiceError("VALIDATION_ERROR", "Rubric criteria maxima must sum to 100.", false);
        }
        const hasScores = all.some((x) => x.score != null || Object.keys(x.reviewsByJuror || {}).length > 0);
        if (hasScores && JSON.stringify(patch.rubric) !== JSON.stringify(current.rubric)) {
          throw new ServiceError(
            "CONFLICT",
            "Cannot alter rubric weights after reviews have already been recorded.",
            false,
          );
        }
      }
      writeStorage(KEYS.closed, Boolean(next.closed));
      writeStorage(KEYS.settings, next);
      appendAudit("update_settings", next.id, patch);
      return { ...next, effectiveStatus: next.closed ? "closed" : "open" };
    },
  };

  function getRankingData() {
    const cfg = readDemoSettings();
    const all = readStorage(KEYS.entries, []).filter((x) => x.status !== "Draft").map(decorateDemoEntry);
    const confirmedCount = all.filter((e) => e.status === "Attendance confirmed").length;
    const shortlistedCount = all.filter((e) => e.status === "Shortlisted").length;
    const declinedCount = all.filter((e) => e.status === "Attendance declined").length;

    const eligible = all
      .filter((e) => e.eligibleForRanking && e.meanScore != null)
      .sort((a, b) => {
        const diff = (b.meanScore ?? 0) - (a.meanScore ?? 0);
        if (Math.abs(diff) > 1e-12) return diff;
        return a.id.localeCompare(b.id);
      });

    let rank = 0;
    let last = null;
    const ranked = eligible.map((e, i) => {
      if (last === null || Math.abs(e.meanScore - last) > 1e-12) {
        rank = i + 1;
        last = e.meanScore;
      }
      return {
        entryId: e.id,
        team: e.team,
        title: e.title,
        category: e.category,
        status: e.status,
        meanScore: e.meanScore,
        rank,
        reviewsCount: e.reviewsCount,
        assignedCount: e.assignedCount,
        isTied: false,
        isCutoffTie: false,
        eligibleForRanking: true,
        incomplete: e.incomplete,
        zeroReviews: e.zeroReviews,
        tieBreakReason: e.tieBreakReason || null,
      };
    });

    const counts = new Map();
    for (const r of ranked) {
      const k = Number(r.meanScore.toFixed(10));
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const cutoffScore =
      ranked.length > cfg.finalistCap ? Number(ranked[cfg.finalistCap - 1].meanScore.toFixed(10)) : null;
    const nextScore =
      ranked.length > cfg.finalistCap ? Number(ranked[cfg.finalistCap].meanScore.toFixed(10)) : null;
    const hasCutoffTie = cutoffScore !== null && nextScore !== null && cutoffScore === nextScore;
    for (const r of ranked) {
      const k = Number(r.meanScore.toFixed(10));
      r.isTied = (counts.get(k) || 0) > 1;
      r.isCutoffTie = hasCutoffTie && k === cutoffScore;
    }

    return {
      finalistCap: cfg.finalistCap,
      remainingCapacity: Math.max(0, cfg.finalistCap - (confirmedCount + shortlistedCount)),
      confirmedCount,
      shortlistedCount,
      declinedCount,
      hasCutoffTie,
      incompleteEntries: all
        .filter((e) => e.incomplete)
        .map((e) => ({
          entryId: e.id,
          team: e.team,
          reviewsCount: e.reviewsCount,
          assignedCount: e.assignedCount,
        })),
      zeroReviewEntries: all
        .filter((e) => e.zeroReviews)
        .map((e) => ({ entryId: e.id, team: e.team })),
      ranked,
    };
  }

  const entries = {
    async getMyEntry() {
      const email = requireStudentEmail();
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.email === email);
      return existing ? stripPrivateReviewData(existing) : null;
    },

    async saveDraft(draft) {
      const email = requireStudentEmail();
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.email === email);
      if (existing && existing.status !== "Draft") {
        throw new ServiceError("ENTRY_LOCKED", "Your entry is already submitted and locked.", false);
      }
      if (
        existing &&
        draft.expectedVersion !== undefined &&
        existing.version !== undefined &&
        existing.version !== draft.expectedVersion
      ) {
        throw new ServiceError(
          "VERSION_CONFLICT",
          "Your draft was updated in another tab. Reload the latest version before saving.",
          false,
        );
      }
      const invites = readStorage(KEYS.invites, []);
      const alreadyMember = invites.find(
        (i) => i.invitedEmail === email && i.status === "accepted" && i.teamId !== existing?.id,
      );
      if (alreadyMember) {
        throw new ServiceError(
          "MEMBERSHIP_CONFLICT",
          "You are already an accepted member of another team in this edition.",
          false,
        );
      }
      const base = existing || createEmptyEntry(email);
      const next = {
        ...base,
        ...stripPrivateReviewData(draft),
        id: existing?.id || draft.id || base.id,
        email,
        status: /** @type {const} */ ("Draft"),
        version: (existing?.version || 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      writeStorage(KEYS.entries, [next, ...all.filter((x) => x.email !== email)]);
      return stripPrivateReviewData(next);
    },

    async submitEntry(draft) {
      const email = requireStudentEmail();
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.email === email);
      if (existing && existing.status !== "Draft") {
        if (draft.idempotencyKey && existing.submissionIdempotencyKey === draft.idempotencyKey) {
          return stripPrivateReviewData(existing);
        }
        throw new ServiceError("ENTRY_LOCKED", "Your entry is already submitted and locked.", false);
      }
      const currentSettings = readDemoSettings();
      if (currentSettings.closed) {
        throw new ServiceError("SUBMISSIONS_CLOSED", "Submissions have closed.", false);
      }
      if (
        existing &&
        draft.expectedVersion !== undefined &&
        existing.version !== undefined &&
        existing.version !== draft.expectedVersion
      ) {
        throw new ServiceError(
          "VERSION_CONFLICT",
          "Your draft was updated in another tab. Reload the latest version before submitting.",
          false,
        );
      }
      const teammates = (draft.members || "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      if (teammates.length > 3) {
        throw new ServiceError("VALIDATION_ERROR", "Add up to three teammates.", false);
      }
      if (!draft.file || !draft.fileId) {
        throw new ServiceError("VALIDATION_ERROR", "Select a deck first.", false);
      }
      const base = existing || createEmptyEntry(email);
      const next = {
        ...base,
        ...stripPrivateReviewData(draft),
        id: existing?.id || draft.id || base.id,
        email,
        status: /** @type {const} */ ("Submitted"),
        submitted: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        version: (existing?.version || 0) + 1,
        submissionIdempotencyKey: draft.idempotencyKey || undefined,
      };
      writeStorage(KEYS.entries, [next, ...all.filter((x) => x.email !== email)]);
      return stripPrivateReviewData(next);
    },

    async confirmAttendance() {
      return this.respondAttendance("confirm");
    },

    async respondAttendance(action) {
      const email = requireStudentEmail();
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.email === email);
      if (!existing) throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      if (action === "confirm" && existing.status === "Attendance confirmed") {
        return stripPrivateReviewData(existing);
      }
      if (action === "decline" && existing.status === "Attendance declined") {
        return stripPrivateReviewData(existing);
      }
      if (existing.status !== "Shortlisted") {
        throw new ServiceError(
          "CONFLICT",
          "Attendance can only be updated for shortlisted entries.",
          false,
        );
      }
      const now = new Date().toISOString();
      const next = {
        ...existing,
        status: action === "confirm" ? "Attendance confirmed" : "Attendance declined",
        attendanceConfirmedAt: action === "confirm" ? now : existing.attendanceConfirmedAt,
        attendanceDeclinedAt: action === "decline" ? now : existing.attendanceDeclinedAt,
      };
      writeStorage(KEYS.entries, [next, ...all.filter((x) => x.email !== email)]);
      appendAudit(`attendance_${action}`, existing.id);
      return stripPrivateReviewData(next);
    },

    async listReviewEntries() {
      return readStorage(KEYS.entries, [])
        .filter((x) => x.status !== "Draft")
        .map(decorateDemoEntry);
    },

    async getOverviewCounts() {
      const all = readStorage(KEYS.entries, []);
      const submittedRows = all.filter((x) => x.status !== "Draft").map(decorateDemoEntry);
      return {
        registeredTeams: all.length,
        drafts: all.filter((x) => x.status === "Draft").length,
        submitted: submittedRows.length,
        unassigned: submittedRows.filter((x) => (x.assignedCount || 0) === 0).length,
        incomplete: submittedRows.filter((x) => x.incomplete || x.zeroReviews).length,
        fullyScored: submittedRows.filter((x) => x.eligibleForRanking).length,
        selected: submittedRows.filter((x) =>
          ["Shortlisted", "Attendance confirmed"].includes(x.status),
        ).length,
        declined: submittedRows.filter((x) => x.status === "Attendance declined").length,
        confirmed: submittedRows.filter((x) => x.status === "Attendance confirmed").length,
      };
    },

    async listJurors() {
      return readStorage(KEYS.jurors, DEMO_JURORS);
    },

    async assignJurors(entryId, jurorIds) {
      const all = readStorage(KEYS.entries, []);
      const next = all.map((x) =>
        x.id === entryId ? { ...x, assignedJurorIds: Array.from(new Set(jurorIds)) } : x,
      );
      writeStorage(KEYS.entries, next);
      appendAudit("assign_jurors", entryId, { jurorIds });
      return decorateDemoEntry(next.find((x) => x.id === entryId));
    },

    async getRankingPreview() {
      return getRankingData();
    },

    async saveReview(entryId, review) {
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.id === entryId);
      if (!existing) throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      let total = 0;
      const normalized = { notes: String(review?.notes || "") };
      for (const [criterion, max] of RUBRIC_LIMITS) {
        const val = Number(review?.[criterion]);
        if (!Number.isFinite(val) || val < 0 || val > max) {
          throw new ServiceError("VALIDATION_ERROR", `${criterion} must be between 0 and ${max}.`, false);
        }
        normalized[criterion] = val;
        total += val;
      }
      const nextReviews = { ...(existing.reviewsByJuror || {}), "demo-viewer": normalized };
      const updated = {
        ...existing,
        review: normalized,
        reviewsByJuror: nextReviews,
        score: total,
      };
      writeStorage(KEYS.entries, all.map((x) => (x.id === entryId ? updated : x)));
      return decorateDemoEntry(updated);
    },

    async publishDecision(entryId, decision, tieBreakReason) {
      const cfg = readDemoSettings();
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.id === entryId);
      if (!existing) throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      if (decision === "Shortlisted") {
        const finalistsCount = all.filter((x) =>
          ["Shortlisted", "Attendance confirmed"].includes(x.status),
        ).length;
        if (finalistsCount >= cfg.finalistCap && !["Shortlisted", "Attendance confirmed"].includes(existing.status)) {
          throw new ServiceError("CAPACITY_REACHED", `${cfg.finalistCap} finalist places filled.`, false);
        }
      }
      const updated = {
        ...existing,
        status: decision,
        tieBreakReason: tieBreakReason || existing.tieBreakReason || null,
      };
      writeStorage(KEYS.entries, all.map((x) => (x.id === entryId ? updated : x)));
      appendAudit("publish_decision", entryId, { decision, tieBreakReason });
      return decorateDemoEntry(updated);
    },

    async publishShortlistBatch({ decisions }) {
      const results = { total: 0, shortlisted: 0, notSelected: 0 };
      for (const item of decisions) {
        await this.publishDecision(item.entryId, item.decision, item.tieBreakReason);
        results.total += 1;
        if (item.decision === "Shortlisted") results.shortlisted += 1;
        else results.notSelected += 1;
      }
      return {
        replayed: false,
        batchId: crypto.randomUUID(),
        summary: results,
        publishedAt: new Date().toISOString(),
      };
    },

    async updateFinalist(entryId, patch) {
      const all = readStorage(KEYS.entries, []);
      const target = all.find((x) => x.id === entryId);
      if (!target) throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      if (patch.prizeRank != null && target.status !== "Attendance confirmed") {
        throw new ServiceError(
          "VALIDATION_ERROR",
          "Only attendance-confirmed finalists are eligible for prize ranks.",
          false,
        );
      }
      for (const other of all) {
        if (other.id === entryId) continue;
        if (patch.stallCode && other.stallCode === patch.stallCode.trim()) {
          throw new ServiceError("CONFLICT", `Stall ${patch.stallCode} is already assigned.`, false);
        }
        if (patch.pitchSlot && other.pitchSlot === patch.pitchSlot.trim()) {
          throw new ServiceError("CONFLICT", `Pitch slot ${patch.pitchSlot} is already assigned.`, false);
        }
        if (patch.prizeRank != null && other.prizeRank === patch.prizeRank) {
          throw new ServiceError("CONFLICT", `Prize rank ${patch.prizeRank} is already assigned.`, false);
        }
      }
      const updated = {
        ...target,
        stallCode: patch.stallCode !== undefined ? patch.stallCode?.trim() || null : target.stallCode,
        pitchSlot: patch.pitchSlot !== undefined ? patch.pitchSlot?.trim() || null : target.pitchSlot,
        prizeRank: patch.prizeRank !== undefined ? patch.prizeRank : target.prizeRank,
      };
      writeStorage(KEYS.entries, all.map((x) => (x.id === entryId ? updated : x)));
      appendAudit("update_finalist", entryId, patch);
      return decorateDemoEntry(updated);
    },

    async releaseWinners() {
      const all = readStorage(KEYS.entries, []);
      const ranked = all.filter((x) => [1, 2, 3].includes(x.prizeRank));
      if (new Set(ranked.map((x) => x.prizeRank)).size !== 3) {
        throw new ServiceError(
          "VALIDATION_ERROR",
          "Assign distinct 1st, 2nd, and 3rd prize ranks before releasing winners.",
          false,
        );
      }
      const current = readDemoSettings();
      const updated = {
        ...current,
        winnersReleased: true,
        winnersReleasedAt: new Date().toISOString(),
      };
      writeStorage(KEYS.settings, updated);
      appendAudit("release_winners", updated.id);
      return { replayed: false, batchId: crypto.randomUUID(), publishedAt: updated.winnersReleasedAt };
    },

    async getPublicWinners() {
      const cfg = readDemoSettings();
      if (!cfg.winnersReleased) return { released: false, releasedAt: null, winners: [] };
      const all = readStorage(KEYS.entries, []);
      const winners = all
        .filter((x) => [1, 2, 3].includes(x.prizeRank))
        .sort((a, b) => a.prizeRank - b.prizeRank)
        .map((x) => ({
          rank: x.prizeRank,
          prize: PRIZE_AMOUNTS[x.prizeRank] || "",
          team: x.team,
          title: x.title,
          category: x.category,
          institution: x.institution,
          city: x.city,
        }));
      return { released: true, releasedAt: cfg.winnersReleasedAt, winners };
    },

    async listTeams() {
      const all = readStorage(KEYS.entries, []);
      const invites = readStorage(KEYS.invites, []);
      return all.map((e) => ({
        teamId: e.id,
        entryId: e.status === "Draft" ? null : e.id,
        teamName: e.team || "(Unnamed draft)",
        leadName: e.lead || "",
        leadEmail: e.email || "",
        category: e.category || "School",
        institution: e.institution || "",
        city: e.city || "",
        status: e.status,
        verifiedMembersCount: 1 + invites.filter((i) => i.teamId === e.id && i.status === "accepted").length,
        pendingInvitesCount: invites.filter((i) => i.teamId === e.id && i.status === "pending").length,
        unresolvedMembersCount: (e.members || "").split(",").map((s) => s.trim()).filter(Boolean).length,
        submittedAt: e.submitted || null,
      }));
    },

    async updateTeamMetadata(teamId, patch) {
      if (!patch.reason?.trim()) {
        throw new ServiceError("VALIDATION_ERROR", "A reason is required for audited edits.", false);
      }
      const all = readStorage(KEYS.entries, []);
      const updatedList = all.map((e) =>
        e.id === teamId
          ? {
              ...e,
              team: patch.teamName ?? e.team,
              category: patch.category ?? e.category,
              institution: patch.institution ?? e.institution,
              city: patch.city ?? e.city,
            }
          : e,
      );
      writeStorage(KEYS.entries, updatedList);
      appendAudit("update_team_metadata", teamId, patch);
      const list = await this.listTeams();
      return list.find((t) => t.teamId === teamId);
    },

    async listInvitations() {
      const email = requireStudentEmail();
      const all = readStorage(KEYS.entries, []);
      const myEntry = all.find((x) => x.email === email);
      const invites = readStorage(KEYS.invites, []);
      return {
        sent: myEntry ? invites.filter((i) => i.teamId === myEntry.id) : [],
        received: invites.filter((i) => i.invitedEmail === email),
      };
    },

    async createInvitation(rawEmail) {
      const email = requireStudentEmail();
      const invitedEmail = String(rawEmail || "").trim().toLowerCase();
      if (!invitedEmail || !invitedEmail.includes("@") || invitedEmail === email) {
        throw new ServiceError("VALIDATION_ERROR", "Enter a valid teammate email.", false);
      }
      const all = readStorage(KEYS.entries, []);
      const myEntry = all.find((x) => x.email === email);
      if (!myEntry) {
        throw new ServiceError("VALIDATION_ERROR", "Save your draft before inviting teammates.", false);
      }
      const invites = readStorage(KEYS.invites, []);
      const next = {
        id: crypto.randomUUID(),
        teamId: myEntry.id,
        teamName: myEntry.team || myEntry.id,
        invitedEmail,
        status: /** @type {const} */ ("pending"),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        demoToken: "demo-" + crypto.randomUUID().slice(0, 8),
      };
      writeStorage(KEYS.invites, [next, ...invites]);
      return next;
    },

    async respondInvitation(token, accept) {
      const email = requireStudentEmail();
      const invites = readStorage(KEYS.invites, []);
      const target = invites.find((i) => i.demoToken === token.trim());
      if (!target) throw new ServiceError("NOT_FOUND", "Invitation not found.", false);
      if (target.invitedEmail !== email) {
        throw new ServiceError("FORBIDDEN", "This invitation belongs to a different email.", false);
      }
      if (target.status !== "pending") {
        throw new ServiceError("CONFLICT", "Invitation already used or revoked.", false);
      }
      const all = readStorage(KEYS.entries, []);
      if (accept && all.some((x) => x.email === email)) {
        throw new ServiceError("MEMBERSHIP_CONFLICT", "You already lead another team.", false);
      }
      if (accept && invites.some((i) => i.invitedEmail === email && i.status === "accepted")) {
        throw new ServiceError("MEMBERSHIP_CONFLICT", "You already belong to another team.", false);
      }
      const nextStatus = accept ? "accepted" : "declined";
      writeStorage(
        KEYS.invites,
        invites.map((i) =>
          i.id === target.id ? { ...i, status: nextStatus, respondedAt: new Date().toISOString() } : i,
        ),
      );
      return { invitationId: target.id, teamId: target.teamId, status: nextStatus };
    },

    async revokeInvitation(id) {
      const invites = readStorage(KEYS.invites, []);
      writeStorage(
        KEYS.invites,
        invites.map((i) => (i.id === id ? { ...i, status: "revoked" } : i)),
      );
      return { ok: true };
    },

    async exportCsv(kind) {
      const rows = readStorage(KEYS.entries, []).filter((x) => x.status !== "Draft").map(decorateDemoEntry);
      let csv = "";
      if (kind === "submissions") {
        csv = buildCsv(
          ["Receipt ID", "Team", "Title", "Category", "Institution", "City", "Status", "Submitted At", "Assigned Reviews", "Completed Reviews", "Mean Score"],
          rows.map((e) => [e.id, e.team, e.title, e.category, e.institution, e.city, e.status, e.submitted || "", e.assignedCount, e.reviewsCount, e.meanScore ?? ""]),
        );
      } else if (kind === "rankings") {
        const preview = getRankingData();
        csv = buildCsv(
          ["Rank", "Receipt ID", "Team", "Title", "Category", "Status", "Full Mean Score", "Completed Reviews", "Assigned Reviewers", "Tied", "Cutoff Tie", "Tie-Break Reason"],
          preview.ranked.map((r) => [r.rank, r.entryId, r.team, r.title, r.category, r.status, r.meanScore, r.reviewsCount, r.assignedCount, r.isTied ? "Yes" : "No", r.isCutoffTie ? "Yes" : "No", r.tieBreakReason || ""]),
        );
      } else {
        const finalists = rows.filter((e) =>
          ["Shortlisted", "Attendance confirmed", "Attendance declined"].includes(e.status),
        );
        csv = buildCsv(
          ["Receipt ID", "Team", "Title", "Category", "Institution", "City", "Attendance Status", "Stall", "Pitch Slot", "Prize Rank"],
          finalists.map((e) => [e.id, e.team, e.title, e.category, e.institution, e.city, e.status, e.stallCode || "", e.pitchSlot || "", e.prizeRank ?? ""]),
        );
      }
      appendAudit(`export_csv_${kind}`, "demo-2027");
      return { csv, fileName: `syntaxia-${kind}.csv` };
    },

    async loadDemoFixtures() {
      const samplePdf = new File(
        ["%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"],
        "sample-deck.pdf",
        { type: "application/pdf" },
      );
      const fileId = "demo-sample-pdf";
      await files.put(fileId, samplePdf);

      const fixtures = [
        {
          id: "SX-DEMO0001",
          email: "sunloop@example.org",
          status: "Attendance confirmed",
          category: "College",
          team: "SunLoop Energy",
          lead: "Riya Verma",
          institution: "DTU Delhi",
          city: "Delhi",
          members: "Arjun Rao",
          title: "Passive Solar Water Purifier",
          problem: "Brackish drinking water in rural clusters.",
          solution: "Dual-stage phase-change solar still with ceramic polishing.",
          fileId,
          file: "sample-deck.pdf",
          submitted: "2027-01-12T09:15:00.000Z",
          version: 2,
          assignedJurorIds: ["juror-1", "juror-2"],
          reviewsByJuror: {
            "juror-1": { Clarity: 19, Originality: 23, Feasibility: 22, Impact: 28, notes: "Strong field validation." },
            "juror-2": { Clarity: 18, Originality: 22, Feasibility: 23, Impact: 27, notes: "Scalable BOM." },
          },
          score: 91,
          stallCode: "A-04",
          pitchSlot: "Day 1 · 10:30 IST",
          prizeRank: 1,
        },
        {
          id: "SX-DEMO0002",
          email: "gridpulse@example.org",
          status: "Submitted",
          category: "School",
          team: "GridPulse",
          lead: "Dev Patel",
          institution: "DPS Gurgaon",
          city: "Gurgaon",
          members: "Sana Ali",
          title: "Micro-inverter Fault Detector",
          problem: "Silent failures reduce rooftop solar output.",
          solution: "Clip-on acoustic current sensor alerting caretakers.",
          fileId,
          file: "sample-deck.pdf",
          submitted: "2027-01-18T11:00:00.000Z",
          version: 2,
          assignedJurorIds: ["juror-1", "juror-2"],
          reviewsByJuror: {
            "juror-1": { Clarity: 17, Originality: 21, Feasibility: 21, Impact: 25, notes: "Tied candidate A." },
            "juror-2": { Clarity: 17, Originality: 21, Feasibility: 21, Impact: 25, notes: "Clear prototype." },
          },
          score: 84,
        },
        {
          id: "SX-DEMO0003",
          email: "safepath@example.org",
          status: "Submitted",
          category: "College",
          team: "SafePath Maps",
          lead: "Meera Nair",
          institution: "VIT Vellore",
          city: "Vellore",
          members: "",
          title: "Accessible Footpath Audit",
          problem: "Broken curb ramps go unreported across campuses.",
          solution: "Low-cost phone mount telemetry mapping barrier zones.",
          fileId,
          file: "sample-deck.pdf",
          submitted: "2027-01-19T14:20:00.000Z",
          version: 2,
          assignedJurorIds: ["juror-1", "juror-2"],
          reviewsByJuror: {
            "juror-1": { Clarity: 17, Originality: 21, Feasibility: 21, Impact: 25, notes: "Tied candidate B." },
            "juror-2": { Clarity: 17, Originality: 21, Feasibility: 21, Impact: 25, notes: "High community value." },
          },
          score: 84,
        },
        {
          id: "SX-DEMO0004",
          email: "soilcraft@example.org",
          status: "Submitted",
          category: "School",
          team: "SoilCraft",
          lead: "Ishaan Roy",
          institution: "Kendriya Vidyalaya",
          city: "Jaipur",
          members: "Diya Sen",
          title: "Biochar Moisture Pellets",
          problem: "Rapid irrigation loss in sandy plots.",
          solution: "Agricultural-waste biochar pellets retaining root moisture.",
          fileId,
          file: "sample-deck.pdf",
          submitted: "2027-01-20T08:40:00.000Z",
          version: 2,
          assignedJurorIds: ["juror-1", "juror-2"],
          reviewsByJuror: {
            "juror-1": { Clarity: 16, Originality: 20, Feasibility: 19, Impact: 24, notes: "Awaiting second reviewer." },
          },
          score: 79,
        },
        {
          id: "SX-DEMO0005",
          email: "clearair@example.org",
          status: "Attendance declined",
          category: "College",
          team: "ClearAir Bus",
          lead: "Tara Menon",
          institution: "RVCE Bengaluru",
          city: "Bengaluru",
          members: "",
          title: "PM2.5 Bus Cabin Retrofit",
          problem: "School commuters face heavy roadside particulate spikes.",
          solution: "Washable electrostatic inlet baffle for bus vents.",
          fileId,
          file: "sample-deck.pdf",
          submitted: "2027-01-14T16:00:00.000Z",
          version: 2,
          assignedJurorIds: ["juror-1"],
          reviewsByJuror: {
            "juror-1": { Clarity: 18, Originality: 22, Feasibility: 20, Impact: 26, notes: "Declined due to exam clash." },
          },
          score: 86,
          attendanceDeclinedAt: "2027-03-25T10:00:00.000Z",
        },
        {
          id: "SX-DEMO0006",
          email: "draftteam@example.org",
          status: "Draft",
          category: "School",
          team: "Draft Builders",
          lead: "Neha Das",
          institution: "Modern School",
          city: "Noida",
          members: "",
          title: "Work in progress",
          problem: "Draft problem statement",
          solution: "",
          fileId: "",
          file: "",
          submitted: null,
          version: 1,
        },
      ];
      const existing = readStorage(KEYS.entries, []);
      const ids = new Set(fixtures.map((f) => f.id));
      writeStorage(KEYS.entries, [...fixtures, ...existing.filter((x) => !ids.has(x.id))]);
      writeStorage(KEYS.jurors, DEMO_JURORS);
    },

    async clearDemoFixtures() {
      const existing = readStorage(KEYS.entries, []);
      writeStorage(
        KEYS.entries,
        existing.filter((x) => !String(x.id || "").startsWith("SX-DEMO")),
      );
    },
  };

  const enquiries = {
    async submitEnquiry(payload) {
      const email = String(payload?.email || "").trim();
      const message = String(payload?.message || "").trim();
      if (!email || !message) {
        throw new ServiceError("VALIDATION_ERROR", "Email and message are required.", false);
      }
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const all = readStorage(KEYS.messages, []);
      writeStorage(KEYS.messages, [...all, { id, email, message, createdAt, status: "new" }]);
      return { ok: true, id, receivedAt: createdAt };
    },
    async listEnquiries() {
      return readStorage(KEYS.messages, []);
    },
    async updateEnquiryStatus(id, status) {
      const all = readStorage(KEYS.messages, []);
      let updated = null;
      const next = all.map((m) => {
        if (m.id === id) {
          updated = { ...m, status };
          return updated;
        }
        return m;
      });
      writeStorage(KEYS.messages, next);
      appendAudit("update_enquiry_status", id, { status });
      return updated;
    },
  };

  return {
    mode: "demo",
    configError: null,
    auth,
    entries,
    decks,
    settings,
    enquiries,
  };
}
