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
 * @typedef {import("./types.js").EnquiryAck} EnquiryAck
 * @typedef {import("./types.js").TeamInvitation} TeamInvitation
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
 * @property {(action: "confirm" | "decline") => Promise<StudentEntry>} [respondAttendance]
 * @property {() => Promise<AdminEntry[]>} listReviewEntries
 * @property {(entryId: string, review: ReviewScores) => Promise<AdminEntry>} saveReview
 * @property {(entryId: string, decision: "Shortlisted" | "Not selected", tieBreakReason?: string) => Promise<AdminEntry>} publishDecision
 * @property {() => Promise<any>} [getOverviewCounts]
 * @property {() => Promise<any[]>} [listJurors]
 * @property {(entryId: string, jurorIds: string[]) => Promise<AdminEntry>} [assignJurors]
 * @property {() => Promise<any>} [getRankingPreview]
 * @property {(payload: any) => Promise<any>} [publishShortlistBatch]
 * @property {(entryId: string, patch: any) => Promise<AdminEntry>} [updateFinalist]
 * @property {(idempotencyKey: string) => Promise<any>} [releaseWinners]
 * @property {() => Promise<any>} [getPublicWinners]
 * @property {() => Promise<any[]>} [listTeams]
 * @property {(teamId: string, patch: any) => Promise<any>} [updateTeamMetadata]
 * @property {() => Promise<{ sent: TeamInvitation[], received: TeamInvitation[] }>} [listInvitations]
 * @property {(email: string) => Promise<TeamInvitation>} [createInvitation]
 * @property {(token: string, accept: boolean) => Promise<any>} [respondInvitation]
 * @property {(id: string) => Promise<any>} [revokeInvitation]
 * @property {(kind: "submissions" | "rankings" | "finalists") => Promise<{ csv: string, fileName: string }>} [exportCsv]
 * @property {() => Promise<void>} [loadDemoFixtures]
 * @property {() => Promise<void>} [clearDemoFixtures]
 */

/**
 * @typedef {Object} DeckStorageService
 * @property {(file: File, maxBytes?: number) => void} validateFile
 * @property {(file: File, onProgress?: (status: string) => void) => Promise<DeckMetadata>} uploadDeck
 * @property {(fileId: string, fallbackName?: string) => Promise<DeckDownload>} downloadDeck
 * @property {(fileId: string, fallbackName?: string) => Promise<DeckDownload>} [previewDeck]
 */

/**
 * @typedef {Object} SettingsService
 * @property {() => Promise<CompetitionSettings>} getSettings
 * @property {(closed: boolean) => Promise<CompetitionSettings>} setSubmissionsClosed
 * @property {(patch: Partial<CompetitionSettings>) => Promise<CompetitionSettings>} [updateSettings]
 */

/**
 * @typedef {Object} EnquiriesService
 * @property {(payload: { email: string, message: string }) => Promise<EnquiryAck>} submitEnquiry
 * @property {() => Promise<Enquiry[]>} listEnquiries
 * @property {(id: string, status: "new" | "in_progress" | "resolved") => Promise<Enquiry>} [updateEnquiryStatus]
 */

/**
 * @typedef {Object} AppServices
 * @property {"demo" | "live" | "walkthrough" | "unconfigured"} mode
 * @property {string | null} configError
 * @property {AuthService} auth
 * @property {EntriesService} entries
 * @property {DeckStorageService} decks
 * @property {SettingsService} settings
 * @property {EnquiriesService} enquiries
 */

export {};
