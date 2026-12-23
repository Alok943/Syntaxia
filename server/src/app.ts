import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { z } from "zod";
import { buildCsv } from "./csv.js";
import { ApiError, isApiError } from "./errors.js";
import { MAX_DECK_BYTES } from "./fileVerifier.js";
import { requireAuth, requireRole, type AuthenticatedRequest } from "./middleware/auth.js";
import type { DataGateway, EmailService } from "./types.js";

export interface AppDependencies {
  allowedOrigins: string[];
  gateway: DataGateway;
  emailService?: EmailService;
}

const draftSchema = z.object({
  id: z.string().max(64).optional(),
  expectedVersion: z.number().int().min(0),
  team: z.string().max(250).optional(),
  lead: z.string().max(250).optional(),
  category: z.enum(["School", "College"]).optional(),
  institution: z.string().max(250).optional(),
  city: z.string().max(250).optional(),
  members: z.string().max(500).optional(),
  title: z.string().max(250).optional(),
  problem: z.string().max(3000).optional(),
  solution: z.string().max(3000).optional(),
  link: z
    .string()
    .max(500)
    .refine((v) => !v || /^https?:\/\//i.test(v), "Prototype URL must start with http:// or https://")
    .optional(),
  fileId: z.string().max(128).optional(),
  file: z.string().max(255).optional(),
});

const submitSchema = draftSchema.extend({
  idempotencyKey: z.string().min(1).max(128).optional(),
  termsAccepted: z.boolean().optional(),
  termsVersion: z.string().max(40).optional(),
  guardianConsent: z.boolean().optional(),
});

const attendanceSchema = z.object({
  action: z.enum(["confirm", "decline"]).default("confirm"),
});

const inviteCreateSchema = z.object({
  email: z.string().email().max(250),
});

const inviteRespondSchema = z.object({
  token: z.string().min(1).max(200),
  accept: z.boolean(),
});

const reviewSchema = z.object({
  Clarity: z.number().int().min(0).max(20),
  Originality: z.number().int().min(0).max(25),
  Feasibility: z.number().int().min(0).max(25),
  Impact: z.number().int().min(0).max(30),
  notes: z.string().max(3000).optional(),
});

const decisionSchema = z.object({
  decision: z.enum(["Shortlisted", "Not selected"]),
  tieBreakReason: z.string().max(500).optional(),
});

const batchPublishSchema = z.object({
  idempotencyKey: z.string().min(1).max(128),
  decisions: z
    .array(
      z.object({
        entryId: z.string().min(1).max(64),
        decision: z.enum(["Shortlisted", "Not selected"]),
        tieBreakReason: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(500),
});

const assignJurorsSchema = z.object({
  jurorIds: z.array(z.string().min(1).max(128)).max(20),
});

const finalistUpdateSchema = z.object({
  stallCode: z.string().max(40).nullable().optional(),
  pitchSlot: z.string().max(80).nullable().optional(),
  prizeRank: z.union([z.literal(1), z.literal(2), z.literal(3), z.null()]).optional(),
  replacementForEntryId: z.string().max(128).nullable().optional(),
  reason: z.string().max(500).optional(),
});

const winnersReleaseSchema = z.object({
  idempotencyKey: z.string().min(1).max(128),
});

const teamMetadataSchema = z.object({
  teamName: z.string().max(250).optional(),
  category: z.enum(["School", "College"]).optional(),
  institution: z.string().max(250).optional(),
  city: z.string().max(250).optional(),
  reason: z.string().trim().min(1).max(500),
});

const settingsSchema = z.object({
  closed: z.boolean().optional(),
  opensAt: z.string().max(64).optional(),
  closesAt: z.string().max(64).optional(),
  reviewEnd: z.string().max(64).optional(),
  finaleStart: z.string().max(64).optional(),
  finaleEnd: z.string().max(64).optional(),
  finalistCap: z.number().int().min(1).max(1000).optional(),
  maxDeckBytes: z.number().int().min(1024).max(MAX_DECK_BYTES).optional(),
  rubric: z
    .array(z.object({ key: z.string().min(1).max(40), max: z.number().int().min(1).max(100) }))
    .min(1)
    .max(10)
    .optional(),
});

const enquirySchema = z.object({
  email: z.string().email().max(250),
  message: z.string().trim().min(1).max(3000),
});

const enquiryStatusSchema = z.object({
  status: z.enum(["new", "in_progress", "resolved"]),
});

const uploadAuthSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().max(200).default("application/octet-stream"),
  sizeBytes: z.number().int().positive().max(MAX_DECK_BYTES),
});

const uploadConfirmSchema = z.object({
  uploadId: z.string().uuid(),
  objectPath: z.string().min(1).max(500),
});

function parseBody<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid input.");
  }
  return parsed.data;
}

export function createApp({ allowedOrigins, gateway, emailService }: AppDependencies) {
  const app = express();
  const originSet = new Set(allowedOrigins);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || originSet.has(origin)) {
          return callback(null, true);
        }
        return callback(new ApiError(403, "ORIGIN_FORBIDDEN", "Origin is not allowed."));
      },
    }),
  );
  app.use(express.json({ limit: "64kb" }));

  const auth = requireAuth(gateway);

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ ok: true, service: "syntaxia-api", timestamp: new Date().toISOString() });
  });

  app.get("/me", auth, async (req: AuthenticatedRequest, res: Response) => {
    res.json(await gateway.getProfileSummary(req.user!));
  });

  app.get("/api/settings", async (_req: Request, res: Response) => {
    res.json(await gateway.getSettings());
  });

  app.patch(
    "/api/settings",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(settingsSchema, req.body);
      if (gateway.updateSettings) {
        res.json(await gateway.updateSettings(req.user!, body));
        return;
      }
      if (body.closed !== undefined) {
        res.json(await gateway.setSubmissionsClosed(req.user!, body.closed));
        return;
      }
      throw new ApiError(501, "NOT_IMPLEMENTED", "Settings update is not supported.");
    },
  );

  app.get("/api/winners", async (_req: Request, res: Response) => {
    if (!gateway.getPublicWinners) {
      res.json({ released: false, releasedAt: null, winners: [] });
      return;
    }
    res.json(await gateway.getPublicWinners());
  });

  app.post("/api/enquiries", async (req: Request, res: Response) => {
    const body = parseBody(enquirySchema, req.body);
    const ack = await gateway.submitEnquiry(body);
    if (emailService) {
      await emailService
        .sendNotification({
          eventKey: `enquiry:${ack.id}`,
          to: body.email.trim(),
          subject: "Syntaxia — Enquiry received",
          html: `<p>Thank you for contacting Syntaxia. We received your message and will respond shortly.</p>`,
          text: "Thank you for contacting Syntaxia. We received your message and will respond shortly.",
        })
        .catch(() => {});
    }
    res.status(201).json(ack);
  });

  app.get(
    "/api/enquiries",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      res.json(await gateway.listEnquiries(req.user!));
    },
  );

  app.patch(
    "/api/enquiries/:id",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.updateEnquiryStatus) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Enquiry updates are not supported.");
      }
      const body = parseBody(enquiryStatusSchema, req.body);
      res.json(await gateway.updateEnquiryStatus(req.user!, String(req.params.id), body.status));
    },
  );

  // Student routes
  app.get("/api/student/entry", auth, async (req: AuthenticatedRequest, res: Response) => {
    const entry = await gateway.getMyEntry(req.user!);
    res.json({ entry });
  });

  app.put("/api/student/entry/draft", auth, async (req: AuthenticatedRequest, res: Response) => {
    const body = parseBody(draftSchema, req.body);
    res.json(await gateway.saveDraft(req.user!, body));
  });

  app.post("/api/student/entry/submit", auth, async (req: AuthenticatedRequest, res: Response) => {
    const body = parseBody(submitSchema, req.body);
    const result = await gateway.submitEntry(req.user!, body);
    if (!result.replayed && emailService && result.notificationEventKey && gateway.processNotificationJob) {
      await gateway.processNotificationJob(result.notificationEventKey, emailService).catch(() => {});
    }
    res.json(result.entry);
  });

  app.post(
    "/api/student/entry/attendance",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(attendanceSchema, req.body || {});
      if (gateway.respondAttendance) {
        res.json(await gateway.respondAttendance(req.user!, body.action));
        return;
      }
      res.json(await gateway.confirmAttendance(req.user!));
    },
  );

  app.get(
    "/api/student/team/invitations",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.listInvitations) {
        res.json({ sent: [], received: [] });
        return;
      }
      res.json(await gateway.listInvitations(req.user!));
    },
  );

  app.post(
    "/api/student/team/invitations",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.createInvitation) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Invitations are not supported.");
      }
      const body = parseBody(inviteCreateSchema, req.body);
      res.status(201).json(await gateway.createInvitation(req.user!, body.email));
    },
  );

  app.post(
    "/api/student/team/invitations/respond",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.respondInvitation) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Invitations are not supported.");
      }
      const body = parseBody(inviteRespondSchema, req.body);
      res.json(await gateway.respondInvitation(req.user!, body.token, body.accept));
    },
  );

  app.delete(
    "/api/student/team/invitations/:id",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.revokeInvitation) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Invitations are not supported.");
      }
      res.json(await gateway.revokeInvitation(req.user!, String(req.params.id)));
    },
  );

  // Deck routes
  app.post(
    "/api/decks/authorize-upload",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(uploadAuthSchema, req.body);
      res.json(await gateway.authorizeDeckUpload(req.user!, body));
    },
  );

  app.post(
    "/api/decks/confirm-upload",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(uploadConfirmSchema, req.body);
      res.status(201).json(await gateway.confirmDeckUpload(req.user!, body));
    },
  );

  app.get(
    "/api/decks/:fileId/download-url",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const disposition = req.query.disposition === "inline" ? "inline" : "attachment";
      res.json(
        await gateway.getDeckDownloadUrl(req.user!, String(req.params.fileId || ""), disposition),
      );
    },
  );

  // Review & Organiser routes
  app.get(
    "/api/review/entries",
    auth,
    requireRole("juror", "organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      res.json(await gateway.listReviewEntries(req.user!));
    },
  );

  app.get(
    "/api/review/overview",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.getOverviewCounts) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Overview metrics not supported.");
      }
      res.json(await gateway.getOverviewCounts(req.user!));
    },
  );

  app.get(
    "/api/staff/jurors",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.listJurors) {
        res.json([]);
        return;
      }
      res.json(await gateway.listJurors(req.user!));
    },
  );

  app.put(
    "/api/review/entries/:id/assignments",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.assignJurors) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Assignments are not supported.");
      }
      const body = parseBody(assignJurorsSchema, req.body);
      res.json(await gateway.assignJurors(req.user!, String(req.params.id), body.jurorIds));
    },
  );

  app.get(
    "/api/review/rankings",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.getRankingPreview) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Rankings are not supported.");
      }
      res.json(await gateway.getRankingPreview(req.user!));
    },
  );

  app.put(
    "/api/review/entries/:id/score",
    auth,
    requireRole("juror", "organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(reviewSchema, req.body);
      res.json(await gateway.saveReview(req.user!, String(req.params.id), body));
    },
  );

  app.post(
    "/api/review/entries/:id/decision",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(decisionSchema, req.body);
      res.json(
        await gateway.publishDecision(
          req.user!,
          String(req.params.id),
          body.decision,
          body.tieBreakReason,
        ),
      );
    },
  );

  app.post(
    "/api/review/publish-batch",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.publishShortlistBatch) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Batch publication not supported.");
      }
      const body = parseBody(batchPublishSchema, req.body);
      res.json(await gateway.publishShortlistBatch(req.user!, body));
    },
  );

  app.patch(
    "/api/review/finalists/:id",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.updateFinalist) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Finalist management not supported.");
      }
      const body = parseBody(finalistUpdateSchema, req.body);
      res.json(await gateway.updateFinalist(req.user!, String(req.params.id), body));
    },
  );

  app.post(
    "/api/review/winners/release",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.releaseWinners) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Winner release not supported.");
      }
      const body = parseBody(winnersReleaseSchema, req.body);
      res.json(await gateway.releaseWinners(req.user!, body.idempotencyKey));
    },
  );

  app.get(
    "/api/admin/teams",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.listTeams) {
        res.json([]);
        return;
      }
      res.json(await gateway.listTeams(req.user!));
    },
  );

  app.patch(
    "/api/admin/teams/:teamId",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!gateway.updateTeamMetadata) {
        throw new ApiError(501, "NOT_IMPLEMENTED", "Team metadata edits not supported.");
      }
      const body = parseBody(teamMetadataSchema, req.body);
      res.json(await gateway.updateTeamMetadata(req.user!, String(req.params.teamId), body));
    },
  );

  // Audited organiser-only CSV exports (no signed URLs, private notes, or secrets)
  app.get(
    "/api/admin/exports/:kind",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const kind = String(req.params.kind);
      let csv = "";
      let rowCount = 0;

      if (kind === "submissions") {
        const entries = await gateway.listReviewEntries(req.user!);
        rowCount = entries.length;
        csv = buildCsv(
          ["Receipt ID", "Team", "Title", "Category", "Institution", "City", "Status", "Submitted At", "Assigned Reviews", "Completed Reviews", "Mean Score"],
          entries.map((e) => [
            e.id,
            e.team,
            e.title,
            e.category,
            e.institution,
            e.city,
            e.status,
            e.submitted || "",
            e.assignedCount ?? 0,
            e.reviewsCount ?? 0,
            e.meanScore ?? "",
          ]),
        );
      } else if (kind === "rankings") {
        if (!gateway.getRankingPreview) {
          throw new ApiError(501, "NOT_IMPLEMENTED", "Rankings not supported.");
        }
        const preview = await gateway.getRankingPreview(req.user!);
        rowCount = preview.ranked.length;
        csv = buildCsv(
          ["Rank", "Receipt ID", "Team", "Title", "Category", "Status", "Full Mean Score", "Completed Reviews", "Assigned Reviewers", "Tied", "Cutoff Tie", "Tie-Break Reason"],
          preview.ranked.map((r) => [
            r.rank,
            r.entryId,
            r.team,
            r.title,
            r.category,
            r.status,
            r.meanScore,
            r.reviewsCount,
            r.assignedCount,
            r.isTied ? "Yes" : "No",
            r.isCutoffTie ? "Yes" : "No",
            r.tieBreakReason || "",
          ]),
        );
      } else if (kind === "finalists") {
        const entries = (await gateway.listReviewEntries(req.user!)).filter((e) =>
          ["Shortlisted", "Attendance confirmed", "Attendance declined"].includes(e.status),
        );
        rowCount = entries.length;
        csv = buildCsv(
          ["Receipt ID", "Team", "Title", "Category", "Institution", "City", "Attendance Status", "Stall", "Pitch Slot", "Prize Rank"],
          entries.map((e) => [
            e.id,
            e.team,
            e.title,
            e.category,
            e.institution,
            e.city,
            e.status,
            e.stallCode || "",
            e.pitchSlot || "",
            e.prizeRank ?? "",
          ]),
        );
      } else {
        throw new ApiError(400, "VALIDATION_ERROR", "Export kind must be submissions, rankings, or finalists.");
      }

      if (gateway.recordExportAudit) {
        await gateway.recordExportAudit(req.user!, kind, rowCount);
      }

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="syntaxia-${kind}.csv"`);
      res.send(csv);
    },
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isApiError(err)) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: "Internal server error.", code: "INTERNAL_ERROR" });
  });

  return app;
}
