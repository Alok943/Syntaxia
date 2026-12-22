export type UserRole = "student" | "juror" | "organiser";

export type EntryStatus =
  | "Draft"
  | "Submitted"
  | "In review"
  | "Shortlisted"
  | "Not selected"
  | "Attendance confirmed";

export type EntryCategory = "School" | "College";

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
  version?: number;
}

export interface AdminEntry extends StudentEntry {
  review?: ReviewScores | null;
  score?: number | null;
}

export interface CompetitionSettings {
  id: string;
  closed: boolean;
  finalistCap: number;
  maxDeckBytes: number;
}

export interface Enquiry {
  id: string;
  email: string;
  message: string;
  createdAt: string;
  status: string;
}

export interface UploadAuthorization {
  objectPath: string;
  signedUrl: string;
  token: string;
}

export interface DeckRecord {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface DownloadAuthorization {
  signedUrl: string;
  fileName: string;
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
  getMyEntry(user: AuthenticatedUser): Promise<StudentEntry | null>;
  saveDraft(user: AuthenticatedUser, draft: Partial<StudentEntry>): Promise<StudentEntry>;
  submitEntry(user: AuthenticatedUser, draft: Partial<StudentEntry>): Promise<StudentEntry>;
  confirmAttendance(user: AuthenticatedUser): Promise<StudentEntry>;
  authorizeDeckUpload(
    user: AuthenticatedUser,
    input: { fileName: string; mimeType: string; sizeBytes: number },
  ): Promise<UploadAuthorization>;
  confirmDeckUpload(
    user: AuthenticatedUser,
    input: { objectPath: string; fileName: string; mimeType: string; sizeBytes: number },
  ): Promise<DeckRecord>;
  getDeckDownloadUrl(user: AuthenticatedUser, fileId: string): Promise<DownloadAuthorization>;
  listReviewEntries(user: AuthenticatedUser): Promise<AdminEntry[]>;
  saveReview(
    user: AuthenticatedUser,
    entryId: string,
    review: ReviewScores,
  ): Promise<AdminEntry>;
  publishDecision(
    user: AuthenticatedUser,
    entryId: string,
    decision: "Shortlisted" | "Not selected",
  ): Promise<AdminEntry>;
  submitEnquiry(input: { email: string; message: string }): Promise<Enquiry>;
  listEnquiries(user: AuthenticatedUser): Promise<Enquiry[]>;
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
