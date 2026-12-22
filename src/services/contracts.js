/**
 * @fileoverview JSDoc interface contracts for Syntaxia asynchronous services.
 */

/**
 * @typedef {import("./types.js").SessionUser} SessionUser
 * @typedef {import("./types.js").OtpChallenge} OtpChallenge
 * @typedef {import("./types.js").StudentEntry} StudentEntry
 * @typedef {import("./types.js").AdminEntry} AdminEntry
 * @typedef {import("./types.js").ReviewScores} ReviewScores
 * @typedef {import("./types.js").DeckMetadata} DeckMetadata
 * @typedef {import("./types.js").DeckDownload} DeckDownload
 * @typedef {import("./types.js").CompetitionSettings} CompetitionSettings
 * @typedef {import("./types.js").Enquiry} Enquiry
 */

/**
 * @typedef {Object} AuthService
 * @property {() => Promise<SessionUser | null>} getSession
 * @property {(listener: (session: SessionUser | null) => void) => () => void} subscribe
 * @property {(email: string) => Promise<OtpChallenge>} requestOtp
 * @property {(email: string, code: string) => Promise<SessionUser>} verifyOtp
 * @property {() => Promise<void>} signOut
 */

/**
 * @typedef {Object} EntriesService
 * @property {() => Promise<StudentEntry | null>} getMyEntry
 * @property {(draft: Partial<StudentEntry>) => Promise<StudentEntry>} saveDraft
 * @property {(draft: Partial<StudentEntry>) => Promise<StudentEntry>} submitEntry
 * @property {() => Promise<StudentEntry>} confirmAttendance
 * @property {() => Promise<AdminEntry[]>} listReviewEntries
 * @property {(entryId: string, review: ReviewScores) => Promise<AdminEntry>} saveReview
 * @property {(entryId: string, decision: "Shortlisted" | "Not selected") => Promise<AdminEntry>} publishDecision
 */

/**
 * @typedef {Object} DeckStorageService
 * @property {(file: File) => void} validateFile
 * @property {(file: File) => Promise<DeckMetadata>} uploadDeck
 * @property {(fileId: string, fallbackName?: string) => Promise<DeckDownload>} downloadDeck
 */

/**
 * @typedef {Object} SettingsService
 * @property {() => Promise<CompetitionSettings>} getSettings
 * @property {(closed: boolean) => Promise<CompetitionSettings>} setSubmissionsClosed
 */

/**
 * @typedef {Object} EnquiriesService
 * @property {(payload: { email: string, message: string }) => Promise<Enquiry>} submitEnquiry
 * @property {() => Promise<Enquiry[]>} listEnquiries
 */

/**
 * @typedef {Object} AppServices
 * @property {"demo" | "live" | "unconfigured"} mode
 * @property {string | null} configError
 * @property {AuthService} auth
 * @property {EntriesService} entries
 * @property {DeckStorageService} decks
 * @property {SettingsService} settings
 * @property {EnquiriesService} enquiries
 */

export {};
