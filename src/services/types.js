/**
 * @fileoverview Shared data contracts, validation rules, and error types for Syntaxia services.
 */

export const RUBRIC_LIMITS = /** @type {const} */ ([
  ["Clarity", 20],
  ["Originality", 25],
  ["Feasibility", 25],
  ["Impact", 30],
]);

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
]);

/**
 * @typedef {"student" | "juror" | "organiser"} UserRole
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
 * @typedef {"Draft" | "Submitted" | "In review" | "Shortlisted" | "Not selected" | "Attendance confirmed"} EntryStatus
 */

/**
 * @typedef {"School" | "College"} EntryCategory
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
 * @property {string | null} [attendanceConfirmedAt]
 */

/**
 * Reviewer/organiser entry representation including private evaluation data.
 * @typedef {StudentEntry & {
 *   review?: ReviewScores | null,
 *   score?: number | null
 * }} AdminEntry
 */

/**
 * @typedef {Object} DeckMetadata
 * @property {string} fileId
 * @property {string} fileName
 * @property {string} [mimeType]
 * @property {number} [sizeBytes]
 */

/**
 * @typedef {Object} DeckDownload
 * @property {Blob} blob
 * @property {string} fileName
 */

/**
 * @typedef {Object} CompetitionSettings
 * @property {string} id
 * @property {boolean} closed
 * @property {number} finalistCap
 * @property {number} maxDeckBytes
 */

/**
 * @typedef {Object} Enquiry
 * @property {string} [id]
 * @property {string} email
 * @property {string} message
 * @property {string} [createdAt]
 * @property {string} [status]
 */

/**
 * @typedef {
 *   | "CONFIG_MISSING"
 *   | "VALIDATION_ERROR"
 *   | "UNAUTHORIZED"
 *   | "FORBIDDEN"
 *   | "NOT_FOUND"
 *   | "CONFLICT"
 *   | "SUBMISSIONS_CLOSED"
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
 * Normalizes an arbitrary thrown value into a ServiceError.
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
  const { review: _review, score: _score, ...studentSafe } = /** @type {AdminEntry} */ (entry);
  return studentSafe;
}

/**
 * Creates a blank draft object for a student email.
 * @param {string} email
 * @returns {StudentEntry}
 */
export function createEmptyEntry(email) {
  return {
    id: "SX-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    email,
    status: "Draft",
    category: "School",
  };
}

/**
 * Validates deck file extension and size constraints.
 * @param {File | null | undefined} file
 * @throws {ServiceError}
 */
export function validateDeckFile(file) {
  if (
    !file ||
    !ALLOWED_DECK_EXTENSIONS.test(file.name) ||
    !file.size ||
    file.size > MAX_DECK_BYTES
  ) {
    throw new ServiceError(
      "VALIDATION_ERROR",
      "Choose a non-empty PDF or PPTX up to 20 MB.",
      false,
    );
  }
}
