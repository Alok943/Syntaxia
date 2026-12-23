export type UserRole = "student" | "juror" | "organiser";

export type EntryStatus =
  | "Draft"
  | "Submitted"
  | "In review"
  | "Shortlisted"
  | "Not selected"
  | "Attendance confirmed"
  | "Attendance declined";

export type EntryCategory = "School" | "College";
export type EnquiryStatus = "new" | "in_progress" | "resolved";
export type EffectiveWindowStatus = "not_open" | "open" | "closed";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  accessToken: string;
}

export interface ReviewScores {
  Clarity: number;
  Originality: number;
  Feasibility: number;
  Impact: number;
  notes?: string;
}

export interface RubricCriterion {
  key: string;
  max: number;
}

export interface LeadSnapshot {
  name: string;
  email: string;
  institution: string;
  city: string;
  category: EntryCategory;
}

export interface TeamInvitation {
  id: string;
  teamId: string;
  teamName?: string;
  invitedEmail: string;
  status: "pending" | "accepted" | "declined" | "revoked" | "expired";
  expiresAt: string;
  respondedAt?: string | null;
  createdAt: string;
  demoToken?: string;
}

export interface StudentEntry {
  id: string;
  email: string;
  status: EntryStatus;
  category: EntryCategory;
  team: string;
  lead: string;
  institution: string;
  city: string;
  members: string;
  title: string;
  problem: string;
  solution: string;
  link: string;
  fileId: string;
  file: string;
  submitted: string | null;
  attendanceConfirmedAt?: string | null;
  attendanceDeclinedAt?: string | null;
  stallCode?: string | null;
  pitchSlot?: string | null;
  prizeRank?: number | null;
  submittedLeadSnapshot?: LeadSnapshot | null;
  unresolvedMembersCount?: number;
  version?: number;
  updatedAt?: string | null;
}

export interface DraftSaveInput extends Partial<StudentEntry> {
  expectedVersion?: number;
}

export interface SubmitEntryInput extends DraftSaveInput {
  idempotencyKey?: string;
  termsAccepted?: boolean;
  termsVersion?: string;
  guardianConsent?: boolean;
}

export interface SubmitEntryResult {
  entry: StudentEntry;
  replayed: boolean;
  notificationEventKey?: string;
  recipientEmail?: string;
}

export interface AdminEntry extends StudentEntry {
  review?: ReviewScores | null;
  score?: number | null;
  meanScore?: number | null;
  assignedJurorIds?: string[];
  assignedCount?: number;
  reviewsCount?: number;
  zeroReviews?: boolean;
  incomplete?: boolean;
  eligibleForRanking?: boolean;
  tieBreakReason?: string | null;
  replacementForEntryId?: string | null;
  deckMimeType?: string | null;
}

export interface RankedEntry {
  entryId: string;
  team: string;
  title: string;
  category: EntryCategory;
  status: EntryStatus;
  meanScore: number;
  rank: number;
  reviewsCount: number;
  assignedCount: number;
  isTied: boolean;
  isCutoffTie: boolean;
  eligibleForRanking: boolean;
  incomplete: boolean;
  zeroReviews: boolean;
  tieBreakReason: string | null;
}

export interface RankingPreview {
  finalistCap: number;
  remainingCapacity: number;
  confirmedCount: number;
  shortlistedCount: number;
  declinedCount: number;
  hasCutoffTie: boolean;
  incompleteEntries: Array<{ entryId: string; team: string; reviewsCount: number; assignedCount: number }>;
  zeroReviewEntries: Array<{ entryId: string; team: string }>;
  ranked: RankedEntry[];
}

export interface PublishBatchInput {
  idempotencyKey: string;
  decisions: Array<{
    entryId: string;
    decision: "Shortlisted" | "Not selected";
    tieBreakReason?: string;
  }>;
}

export interface PublishBatchResult {
  replayed: boolean;
  batchId: string;
  summary: { total: number; shortlisted: number; notSelected: number };
  publishedAt: string;
}

export interface FinalistUpdateInput {
  stallCode?: string | null;
  pitchSlot?: string | null;
  prizeRank?: 1 | 2 | 3 | null;
  replacementForEntryId?: string | null;
  reason?: string;
}

export interface PublicWinner {
  rank: 1 | 2 | 3;
  prize: string;
  team: string;
  title: string;
  category: EntryCategory;
  institution: string;
  city: string;
}

export interface WinnersPayload {
  released: boolean;
  releasedAt?: string | null;
  winners: PublicWinner[];
}

export interface TeamDirectoryItem {
  teamId: string;
  entryId: string | null;
  teamName: string;
  leadName: string;
  leadEmail: string;
  category: EntryCategory;
  institution: string;
  city: string;
  status: EntryStatus;
  verifiedMembersCount: number;
  pendingInvitesCount: number;
  unresolvedMembersCount: number;
  submittedAt: string | null;
}

export interface TeamMetadataUpdateInput {
  teamName?: string;
  category?: EntryCategory;
  institution?: string;
  city?: string;
  reason: string;
}

export interface StaffJuror {
  id: string;
  email: string;
  name: string;
}

export interface CompetitionSettings {
  id: string;
  closed: boolean;
  effectiveStatus?: EffectiveWindowStatus;
  finalistCap: number;
  maxDeckBytes: number;
  opensAt?: string;
  closesAt?: string;
  reviewEnd?: string;
  finaleStart?: string;
  finaleEnd?: string;
  rubric?: RubricCriterion[];
  winnersReleased?: boolean;
  winnersReleasedAt?: string | null;
}

export interface SettingsUpdateInput {
  closed?: boolean;
  opensAt?: string;
  closesAt?: string;
  reviewEnd?: string;
  finaleStart?: string;
  finaleEnd?: string;
  finalistCap?: number;
  maxDeckBytes?: number;
  rubric?: RubricCriterion[];
}

export interface DeskOverviewCounts {
  registeredTeams: number;
  drafts: number;
  submitted: number;
  unassigned: number;
  incomplete: number;
  fullyScored: number;
  selected: number;
  declined: number;
  confirmed: number;
}

export interface Enquiry {
  id: string;
  email: string;
  message: string;
  createdAt: string;
  status: EnquiryStatus;
}

export interface EnquiryAck {
  ok: true;
  id: string;
  receivedAt: string;
}

export interface UploadAuthorization {
  uploadId: string;
  objectPath: string;
  signedUrl: string;
  token: string;
  expiresAt: string;
}

export interface DeckRecord {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  verificationStatus: "verified" | "pending" | "rejected";
  scanResult: "pending" | "clean" | "rejected";
}

export interface DownloadAuthorization {
  signedUrl: string;
  fileName: string;
  mimeType?: string;
}

export interface DataGateway {
  verifyToken(accessToken: string): Promise<AuthenticatedUser>;
  getProfileSummary(user: AuthenticatedUser): Promise<{
    userId: string;
    email: string;
    role: UserRole;
    name: string;
    institution: string;
    city: string;
  }>;
  getSettings(): Promise<CompetitionSettings>;
  setSubmissionsClosed(user: AuthenticatedUser, closed: boolean): Promise<CompetitionSettings>;
  updateSettings?(user: AuthenticatedUser, patch: SettingsUpdateInput): Promise<CompetitionSettings>;
  getPublicWinners?(): Promise<WinnersPayload>;
  getMyEntry(user: AuthenticatedUser): Promise<StudentEntry | null>;
  saveDraft(user: AuthenticatedUser, draft: DraftSaveInput): Promise<StudentEntry>;
  submitEntry(user: AuthenticatedUser, draft: SubmitEntryInput): Promise<SubmitEntryResult>;
  confirmAttendance(user: AuthenticatedUser): Promise<StudentEntry>;
  respondAttendance?(user: AuthenticatedUser, action: "confirm" | "decline"): Promise<StudentEntry>;
  createInvitation?(user: AuthenticatedUser, invitedEmail: string): Promise<TeamInvitation>;
  listInvitations?(user: AuthenticatedUser): Promise<{ sent: TeamInvitation[]; received: TeamInvitation[] }>;
  respondInvitation?(user: AuthenticatedUser, token: string, accept: boolean): Promise<{ invitationId: string; teamId: string; status: string }>;
  revokeInvitation?(user: AuthenticatedUser, invitationId: string): Promise<{ ok: true }>;
  authorizeDeckUpload(
    user: AuthenticatedUser,
    input: { fileName: string; mimeType: string; sizeBytes: number },
  ): Promise<UploadAuthorization>;
  confirmDeckUpload(
    user: AuthenticatedUser,
    input: { uploadId: string; objectPath: string },
  ): Promise<DeckRecord>;
  getDeckDownloadUrl(
    user: AuthenticatedUser,
    fileId: string,
    disposition?: "inline" | "attachment",
  ): Promise<DownloadAuthorization>;
  listReviewEntries(user: AuthenticatedUser): Promise<AdminEntry[]>;
  getOverviewCounts?(user: AuthenticatedUser): Promise<DeskOverviewCounts>;
  listJurors?(user: AuthenticatedUser): Promise<StaffJuror[]>;
  assignJurors?(user: AuthenticatedUser, entryPublicCode: string, jurorIds: string[]): Promise<AdminEntry>;
  getRankingPreview?(user: AuthenticatedUser): Promise<RankingPreview>;
  saveReview(
    user: AuthenticatedUser,
    entryId: string,
    review: ReviewScores,
  ): Promise<AdminEntry>;
  publishDecision(
    user: AuthenticatedUser,
    entryId: string,
    decision: "Shortlisted" | "Not selected",
    tieBreakReason?: string,
  ): Promise<AdminEntry>;
  publishShortlistBatch?(user: AuthenticatedUser, input: PublishBatchInput): Promise<PublishBatchResult>;
  updateFinalist?(user: AuthenticatedUser, entryPublicCode: string, input: FinalistUpdateInput): Promise<AdminEntry>;
  releaseWinners?(user: AuthenticatedUser, idempotencyKey: string): Promise<{ replayed: boolean; batchId: string; publishedAt: string }>;
  listTeams?(user: AuthenticatedUser): Promise<TeamDirectoryItem[]>;
  updateTeamMetadata?(user: AuthenticatedUser, teamId: string, input: TeamMetadataUpdateInput): Promise<TeamDirectoryItem>;
  recordExportAudit?(user: AuthenticatedUser, kind: string, rowCount: number): Promise<void>;
  submitEnquiry(input: { email: string; message: string }): Promise<EnquiryAck>;
  listEnquiries(user: AuthenticatedUser): Promise<Enquiry[]>;
  updateEnquiryStatus?(user: AuthenticatedUser, id: string, status: EnquiryStatus): Promise<Enquiry>;
  processNotificationJob?(
    eventKey: string,
    emailService: EmailService,
  ): Promise<void>;
}

export interface EmailService {
  sendNotification(input: {
    eventKey: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<{ sent: boolean; skippedReason?: string }>;
}
