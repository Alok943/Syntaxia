/**
 * @fileoverview Local browser demo adapter backed by localStorage and IndexedDB.
 * Preserved for offline/demo walkthroughs and regression tests.
 */

import {
  FINALIST_CAP,
  MAX_DECK_BYTES,
  RUBRIC_LIMITS,
  ServiceError,
  createEmptyEntry,
  stripPrivateReviewData,
  validateDeckFile,
} from "./types.js";

const KEYS = {
  session: "session",
  entries: "entries",
  closed: "closed",
  messages: "messages",
};

const DB_NAME = "syntaxia";
const DB_VERSION = 1;
const DB_STORE = "files";
const OTP_TTL_MS = 300_000;

/**
 * @template T
 * @param {string} key
 * @param {T} fallback
 * @returns {T}
 */
function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch (err) {
    throw new ServiceError("STORAGE_ERROR", "Could not read local demo storage.", true, err);
  }
}

/**
 * @param {string} key
 * @param {unknown} value
 */
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    throw new ServiceError("STORAGE_ERROR", "Could not save to local demo storage.", true, err);
  }
}

/**
 * @returns {string | null}
 */
function readSessionEmail() {
  try {
    const raw = localStorage.getItem(KEYS.session);
    return raw ? raw.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} key
 * @param {File} [file]
 * @returns {Promise<Blob | File | undefined>}
 */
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

/**
 * @returns {import("./contracts.js").AppServices}
 */
export function createDemoServices() {
  /** @type {Set<(session: import("./types.js").SessionUser | null) => void>} */
  const authListeners = new Set();
  /** @type {Map<string, { pin: string, until: number }>} */
  const otpChallenges = new Map();

  function currentSessionUser() {
    const email = readSessionEmail();
    return email ? { email, role: /** @type {const} */ ("student") } : null;
  }

  function notifyAuth() {
    const session = currentSessionUser();
    for (const listener of authListeners) {
      listener(session);
    }
  }

  function requireStudentEmail() {
    const email = readSessionEmail();
    if (!email) {
      throw new ServiceError("UNAUTHORIZED", "Please sign in to access your entry.", false);
    }
    return email;
  }

  /** @type {import("./contracts.js").AuthService} */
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
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      const expiresAt = Date.now() + OTP_TTL_MS;
      otpChallenges.set(email, { pin, until: expiresAt });
      return { email, expiresAt, demoPin: pin };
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
      try {
        localStorage.setItem(KEYS.session, email);
      } catch (err) {
        throw new ServiceError("STORAGE_ERROR", "Could not persist demo session.", true, err);
      }
      const user = { email, role: /** @type {const} */ ("student") };
      notifyAuth();
      return user;
    },

    async signOut() {
      try {
        localStorage.removeItem(KEYS.session);
      } catch (err) {
        throw new ServiceError("STORAGE_ERROR", "Could not clear demo session.", true, err);
      }
      notifyAuth();
    },
  };

  /** @type {import("./contracts.js").DeckStorageService} */
  const decks = {
    validateFile(file) {
      validateDeckFile(file);
    },

    async uploadDeck(file) {
      validateDeckFile(file);
      const fileId = crypto.randomUUID();
      await idbDeckOp(fileId, file);
      return {
        fileId,
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
      };
    },

    async downloadDeck(fileId, fallbackName = "deck") {
      if (!fileId) {
        throw new ServiceError("NOT_FOUND", "Deck unavailable in this browser.", false);
      }
      const file = await idbDeckOp(fileId);
      if (!file) {
        throw new ServiceError("NOT_FOUND", "Deck unavailable in this browser.", false);
      }
      return {
        blob: file,
        fileName: file instanceof File && file.name ? file.name : fallbackName,
      };
    },
  };

  /** @type {import("./contracts.js").SettingsService} */
  const settings = {
    async getSettings() {
      const closed = Boolean(readStorage(KEYS.closed, false));
      return {
        id: "demo-2027",
        closed,
        finalistCap: FINALIST_CAP,
        maxDeckBytes: MAX_DECK_BYTES,
      };
    },

    async setSubmissionsClosed(closed) {
      const nextClosed = Boolean(closed);
      writeStorage(KEYS.closed, nextClosed);
      return {
        id: "demo-2027",
        closed: nextClosed,
        finalistCap: FINALIST_CAP,
        maxDeckBytes: MAX_DECK_BYTES,
      };
    },
  };

  /** @type {import("./contracts.js").EntriesService} */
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
        throw new ServiceError("CONFLICT", "Your entry is already submitted and locked.", false);
      }
      const base = existing || createEmptyEntry(email);
      const next = {
        ...base,
        ...stripPrivateReviewData(/** @type {import("./types.js").StudentEntry} */ (draft)),
        id: existing?.id || draft.id || base.id,
        email,
        status: /** @type {const} */ ("Draft"),
      };
      writeStorage(KEYS.entries, [next, ...all.filter((x) => x.email !== email)]);
      return stripPrivateReviewData(next);
    },

    async submitEntry(draft) {
      const email = requireStudentEmail();
      const currentSettings = await settings.getSettings();
      if (currentSettings.closed) {
        throw new ServiceError("SUBMISSIONS_CLOSED", "Submissions have closed.", false);
      }
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.email === email);
      if (existing && existing.status !== "Draft") {
        throw new ServiceError("CONFLICT", "Your entry is already submitted and locked.", false);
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
        ...stripPrivateReviewData(/** @type {import("./types.js").StudentEntry} */ (draft)),
        id: existing?.id || draft.id || base.id,
        email,
        status: /** @type {const} */ ("Submitted"),
        submitted: new Date().toISOString(),
      };
      writeStorage(KEYS.entries, [next, ...all.filter((x) => x.email !== email)]);
      return stripPrivateReviewData(next);
    },

    async confirmAttendance() {
      const email = requireStudentEmail();
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.email === email);
      if (!existing) {
        throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      }
      if (existing.status !== "Shortlisted") {
        throw new ServiceError(
          "CONFLICT",
          "Attendance can only be confirmed for shortlisted entries.",
          false,
        );
      }
      const next = {
        ...existing,
        status: /** @type {const} */ ("Attendance confirmed"),
        attendanceConfirmedAt: new Date().toISOString(),
      };
      writeStorage(KEYS.entries, [next, ...all.filter((x) => x.email !== email)]);
      return stripPrivateReviewData(next);
    },

    async listReviewEntries() {
      const all = readStorage(KEYS.entries, []);
      return all.filter((x) => x.status !== "Draft");
    },

    async saveReview(entryId, review) {
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.id === entryId);
      if (!existing) {
        throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      }
      let total = 0;
      /** @type {Record<string, unknown>} */
      const normalized = { notes: String(review?.notes || "") };
      for (const [criterion, max] of RUBRIC_LIMITS) {
        const val = Number(review?.[criterion]);
        if (!Number.isFinite(val) || val < 0 || val > max) {
          throw new ServiceError(
            "VALIDATION_ERROR",
            `${criterion} must be between 0 and ${max}.`,
            false,
          );
        }
        normalized[criterion] = val;
        total += val;
      }
      const updated = {
        ...existing,
        review: /** @type {import("./types.js").ReviewScores} */ (normalized),
        score: total,
      };
      writeStorage(
        KEYS.entries,
        all.map((x) => (x.id === entryId ? updated : x)),
      );
      return updated;
    },

    async publishDecision(entryId, decision) {
      const all = readStorage(KEYS.entries, []);
      const existing = all.find((x) => x.id === entryId);
      if (!existing) {
        throw new ServiceError("NOT_FOUND", "Entry not found.", false);
      }
      if (decision === "Shortlisted") {
        const finalistsCount = all.filter((x) =>
          ["Shortlisted", "Attendance confirmed"].includes(x.status),
        ).length;
        if (finalistsCount >= FINALIST_CAP) {
          throw new ServiceError("CAPACITY_REACHED", "100 finalist places filled.", false);
        }
      }
      const updated = { ...existing, status: decision };
      writeStorage(
        KEYS.entries,
        all.map((x) => (x.id === entryId ? updated : x)),
      );
      return updated;
    },
  };

  /** @type {import("./contracts.js").EnquiriesService} */
  const enquiries = {
    async submitEnquiry(payload) {
      const email = String(payload?.email || "").trim();
      const message = String(payload?.message || "").trim();
      if (!email || !message) {
        throw new ServiceError("VALIDATION_ERROR", "Email and message are required.", false);
      }
      const next = {
        id: crypto.randomUUID(),
        email,
        message,
        createdAt: new Date().toISOString(),
        status: "new",
      };
      const all = readStorage(KEYS.messages, []);
      writeStorage(KEYS.messages, [...all, next]);
      return next;
    },

    async listEnquiries() {
      return readStorage(KEYS.messages, []);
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
