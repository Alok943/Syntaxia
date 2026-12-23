/**
 * @fileoverview Shared data contracts, validation rules, and error types for Syntaxia services.
 */

export const RUBRIC_LIMITS = /** @type {const} */ ([
  ["Clarity", 20],
  ["Originality", 25],
  ["Feasibility", 25],
  ["Impact", 30],
]);

/**
 * Typed at any sign-in form, this opens the isolated sample walkthrough. It is not an account:
 * no code is sent and no live data is reachable. `.test` can never be a real mailbox.
 */
export const DEMO_EMAIL = "demo@syntaxia.test";

export const FINALIST_CAP = 100;
export const MAX_DECK_BYTES = 20 * 1024 * 1024;
export const ALLOWED_DECK_EXTENSIONS = /\.(pdf|pptx)$/i;
export const ALLOWED_STATUSES = /** @type {const} */ ([
  "Draft",
  "Submitted",
  "In review",
  "Shortlisted",
  "Not selected",
  "Attendance confirmed",
  "Attendance declined",
]);

export const PRIZE_AMOUNTS = /** @type {Record<number, string>} */ ({
  1: "₹1,00,000",
  2: "₹50,000",
  3: "₹30,000",
});

/**
 * @typedef {"student" | "juror" | "organiser"} UserRole
 * @typedef {"Draft" | "Submitted" | "In review" | "Shortlisted" | "Not selected" | "Attendance confirmed" | "Attendance declined"} EntryStatus
 * @typedef {"School" | "College"} EntryCategory
 * @typedef {"new" | "in_progress" | "resolved"} EnquiryStatus
 * @typedef {"not_open" | "open" | "closed"} EffectiveWindowStatus
 */

/**
 * @typedef {Object} SessionUser
 * @property {string} email
 * @property {UserRole} role
 * @property {string} [userId]
 */

/**
 * @typedef {Object} OtpChallenge
 * @property {string} email
 * @property {number} expiresAt
 * @property {string} [demoPin] Populated only by the local demo adapter.
 * @property {number} [resendAvailableAt]
 */

/**
 * @typedef {Object} ReviewScores
 * @property {number} Clarity
 * @property {number} Originality
 * @property {number} Feasibility
 * @property {number} Impact
 * @property {string} [notes]
 */

/**
 * @typedef {Object} TeamInvitation
 * @property {string} id
 * @property {string} teamId
 * @property {string} [teamName]
 * @property {string} invitedEmail
 * @property {"pending" | "accepted" | "declined" | "revoked" | "expired"} status
 * @property {string} expiresAt
 * @property {string | null} [respondedAt]
 * @property {string} createdAt
 * @property {string} [demoToken]
 */

/**
 * Student-safe entry representation. Private review fields (`review`, `score`) are omitted.
 * @typedef {Object} StudentEntry
 * @property {string} id
 * @property {string} email
 * @property {EntryStatus} status
 * @property {EntryCategory} category
 * @property {string} [team]
 * @property {string} [lead]
 * @property {string} [institution]
 * @property {string} [city]
 * @property {string} [members]
 * @property {string} [title]
 * @property {string} [problem]
 * @property {string} [solution]
 * @property {string} [link]
 * @property {string} [fileId]
 * @property {string} [file]
 * @property {string | null} [submitted]
 * @property {string | null} [updatedAt]
 * @property {string | null} [attendanceConfirmedAt]
 * @property {string | null} [attendanceDeclinedAt]
 * @property {string | null} [stallCode]
 * @property {string | null} [pitchSlot]
 * @property {number | null} [prizeRank]
 * @property {number} [unresolvedMembersCount]
 * @property {number} [version]
 * @property {number} [expectedVersion]
 * @property {string} [idempotencyKey]
 * @property {boolean} [termsAccepted]
 * @property {string} [termsVersion]
 * @property {boolean} [guardianConsent]
 */

/**
 * @typedef {StudentEntry & {
 *   review?: ReviewScores | null,
 *   score?: number | null,
 *   meanScore?: number | null,
 *   assignedJurorIds?: string[],
 *   assignedCount?: number,
 *   reviewsCount?: number,
 *   zeroReviews?: boolean,
 *   incomplete?: boolean,
 *   eligibleForRanking?: boolean,
 *   tieBreakReason?: string | null,
 *   replacementForEntryId?: string | null,
 *   deckMimeType?: string | null
 * }} AdminEntry
 */

/**
 * @typedef {Object} DeckMetadata
 * @property {string} fileId
 * @property {string} fileName
 * @property {string} [mimeType]
 * @property {number} [sizeBytes]
 * @property {"verified" | "pending" | "rejected"} [verificationStatus]
 * @property {"pending" | "clean" | "rejected"} [scanResult]
 */

/**
 * @typedef {Object} DeckDownload
 * @property {Blob} blob
 * @property {string} fileName
 * @property {string} [mimeType]
 */

/**
 * @typedef {Object} CompetitionSettings
 * @property {string} id
 * @property {boolean} closed
 * @property {EffectiveWindowStatus} [effectiveStatus]
 * @property {number} finalistCap
 * @property {number} maxDeckBytes
 * @property {string} [opensAt]
 * @property {string} [closesAt]
 * @property {string} [reviewEnd]
 * @property {string} [finaleStart]
 * @property {string} [finaleEnd]
 * @property {Array<{ key: string, max: number }>} [rubric]
 * @property {boolean} [winnersReleased]
 * @property {string | null} [winnersReleasedAt]
 */

/**
 * @typedef {Object} Enquiry
 * @property {string} [id]
 * @property {string} email
 * @property {string} message
 * @property {string} [createdAt]
 * @property {EnquiryStatus} [status]
 */

/**
 * @typedef {Object} EnquiryAck
 * @property {true} ok
 * @property {string} [id]
 * @property {string} [receivedAt]
 */

/**
 * @typedef {
 *   | "CONFIG_MISSING"
 *   | "VALIDATION_ERROR"
 *   | "UNAUTHORIZED"
 *   | "FORBIDDEN"
 *   | "NOT_FOUND"
 *   | "CONFLICT"
 *   | "VERSION_CONFLICT"
 *   | "MEMBERSHIP_CONFLICT"
 *   | "ENTRY_LOCKED"
 *   | "INCOMPLETE_REVIEWS"
 *   | "SUBMISSIONS_CLOSED"
 *   | "SUBMISSIONS_NOT_OPEN"
 *   | "CAPACITY_REACHED"
 *   | "STORAGE_ERROR"
 *   | "UNKNOWN_ERROR"
 * } ServiceErrorCode
 */

export class ServiceError extends Error {
  /**
   * @param {ServiceErrorCode} code
   * @param {string} message
   * @param {boolean} [retryable=false]
   * @param {unknown} [cause]
   */
  constructor(code, message, retryable = false, cause = undefined) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.retryable = retryable;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * @param {unknown} err
 * @param {string} [fallbackMessage="Request failed. Please try again."]
 * @param {boolean} [retryable=true]
 * @returns {ServiceError}
 */
export function toServiceError(
  err,
  fallbackMessage = "Request failed. Please try again.",
  retryable = true,
) {
  if (err instanceof ServiceError) return err;
  if (err instanceof Error) {
    return new ServiceError("UNKNOWN_ERROR", err.message || fallbackMessage, retryable, err);
  }
  return new ServiceError("UNKNOWN_ERROR", fallbackMessage, retryable, err);
}

/**
 * Strips private review scores and notes before returning an entry to student callers.
 * @param {AdminEntry | StudentEntry} entry
 * @returns {StudentEntry}
 */
export function stripPrivateReviewData(entry) {
  const {
    review: _review,
    score: _score,
    reviewsByJuror: _reviewsByJuror,
    meanScore: _meanScore,
    assignedJurorIds: _assignedJurorIds,
    assignedCount: _assignedCount,
    reviewsCount: _reviewsCount,
    zeroReviews: _zeroReviews,
    incomplete: _incomplete,
    eligibleForRanking: _eligibleForRanking,
    tieBreakReason: _tieBreakReason,
    ...studentSafe
  } = /** @type {AdminEntry} */ (entry);
  return studentSafe;
}

/**
 * The form asks for one project summary. The API and database still require both `problem` and
 * `solution`, so the form stores the summary in each. Older entries with two answers are joined.
 * @param {StudentEntry} entry
 * @returns {string}
 */
export function projectSummary({ problem = "", solution = "" }) {
  return problem === solution ? problem : [problem, solution].filter(Boolean).join("\n\n");
}

/**
 * @param {string} email
 * @returns {StudentEntry}
 */
export function createEmptyEntry(email) {
  return {
    id: "SX-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    email,
    status: "Draft",
    category: "School",
    version: 0,
  };
}

/**
 * @param {File | null | undefined} file
 * @param {number} [maxBytes=MAX_DECK_BYTES]
 * @throws {ServiceError}
 */
export function validateDeckFile(file, maxBytes = MAX_DECK_BYTES) {
  if (
    !file ||
    !ALLOWED_DECK_EXTENSIONS.test(file.name) ||
    !file.size ||
    file.size > maxBytes
  ) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new ServiceError(
      "VALIDATION_ERROR",
      `Choose a non-empty PDF or PPTX up to ${mb} MB.`,
      false,
    );
  }
}

/**
 * Formats an ISO timestamp into Indian Standard Time (Asia/Kolkata).
 * @param {string | null | undefined} iso
 * @returns {string}
 */
export function formatSubmittedIST(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date) + " IST"
  );
}

/**
 * Converts an ISO timestamp to `YYYY-MM-DDTHH:mm` in Asia/Kolkata for datetime-local inputs.
 * @param {string | null | undefined} iso
 * @returns {string}
 */
export function isoToIstInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/**
 * Parses a `YYYY-MM-DDTHH:mm` value as IST (+05:30) into an ISO string.
 * @param {string} localValue
 * @returns {string}
 */
export function istInputToIso(localValue) {
  if (!localValue) return "";
  const normalized = localValue.length === 16 ? `${localValue}:00+05:30` : localValue;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}
