import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { z } from "zod";
import { ApiError, isApiError } from "./errors.js";
import { requireAuth, requireRole, type AuthenticatedRequest } from "./middleware/auth.js";
import type { DataGateway, EmailService } from "./types.js";

export interface AppDependencies {
  allowedOrigins: string[];
  gateway: DataGateway;
  emailService?: EmailService;
}

const draftSchema = z.object({
  id: z.string().max(64).optional(),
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

const reviewSchema = z.object({
  Clarity: z.number().int().min(0).max(20),
  Originality: z.number().int().min(0).max(25),
  Feasibility: z.number().int().min(0).max(25),
  Impact: z.number().int().min(0).max(30),
  notes: z.string().max(3000).optional(),
});

const decisionSchema = z.object({
  decision: z.enum(["Shortlisted", "Not selected"]),
});

const settingsSchema = z.object({
  closed: z.boolean(),
});

const enquirySchema = z.object({
  email: z.string().email().max(250),
  message: z.string().trim().min(1).max(3000),
});

const uploadAuthSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().max(200).default("application/octet-stream"),
  sizeBytes: z.number().int().positive().max(20 * 1024 * 1024),
});

const uploadConfirmSchema = uploadAuthSchema.extend({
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
    res.json({
      ok: true,
      service: "syntaxia-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/me", auth, async (req: AuthenticatedRequest, res: Response) => {
    const profile = await gateway.getProfileSummary(req.user!);
    res.json(profile);
  });

  app.get("/api/settings", async (_req: Request, res: Response) => {
    const settings = await gateway.getSettings();
    res.json(settings);
  });

  app.patch(
    "/api/settings",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(settingsSchema, req.body);
      const updated = await gateway.setSubmissionsClosed(req.user!, body.closed);
      res.json(updated);
    },
  );

  app.post("/api/enquiries", async (req: Request, res: Response) => {
    const body = parseBody(enquirySchema, req.body);
    const saved = await gateway.submitEnquiry(body);
    if (emailService) {
      await emailService
        .sendNotification({
          eventKey: `enquiry:${saved.id}`,
          to: saved.email,
          subject: "Syntaxia — Enquiry received",
          html: `<p>Thank you for contacting Syntaxia. We received your message and will respond shortly.</p>`,
          text: "Thank you for contacting Syntaxia. We received your message and will respond shortly.",
        })
        .catch(() => {});
    }
    res.status(201).json(saved);
  });

  app.get(
    "/api/enquiries",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const list = await gateway.listEnquiries(req.user!);
      res.json(list);
    },
  );

  app.get("/api/student/entry", auth, async (req: AuthenticatedRequest, res: Response) => {
    const entry = await gateway.getMyEntry(req.user!);
    res.json({ entry });
  });

  app.put("/api/student/entry/draft", auth, async (req: AuthenticatedRequest, res: Response) => {
    const body = parseBody(draftSchema, req.body);
    const saved = await gateway.saveDraft(req.user!, body);
    res.json(saved);
  });

  app.post("/api/student/entry/submit", auth, async (req: AuthenticatedRequest, res: Response) => {
    const body = parseBody(draftSchema, req.body);
    const submitted = await gateway.submitEntry(req.user!, body);
    if (emailService) {
      await emailService
        .sendNotification({
          eventKey: `submission:${submitted.id}`,
          to: req.user!.email,
          subject: `Syntaxia submission receipt (${submitted.id})`,
          html: `<p>Your team's entry <strong>${submitted.id}</strong> was submitted and locked.</p>`,
          text: `Your team's entry ${submitted.id} was submitted and locked.`,
        })
        .catch(() => {});
    }
    res.json(submitted);
  });

  app.post(
    "/api/student/entry/attendance",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const updated = await gateway.confirmAttendance(req.user!);
      res.json(updated);
    },
  );

  app.post(
    "/api/decks/authorize-upload",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(uploadAuthSchema, req.body);
      const authz = await gateway.authorizeDeckUpload(req.user!, body);
      res.json(authz);
    },
  );

  app.post(
    "/api/decks/confirm-upload",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(uploadConfirmSchema, req.body);
      const record = await gateway.confirmDeckUpload(req.user!, body);
      res.status(201).json(record);
    },
  );

  app.get(
    "/api/decks/:fileId/download-url",
    auth,
    async (req: AuthenticatedRequest, res: Response) => {
      const fileId = String(req.params.fileId || "");
      const download = await gateway.getDeckDownloadUrl(req.user!, fileId);
      res.json(download);
    },
  );

  app.get(
    "/api/review/entries",
    auth,
    requireRole("juror", "organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const entries = await gateway.listReviewEntries(req.user!);
      res.json(entries);
    },
  );

  app.put(
    "/api/review/entries/:id/score",
    auth,
    requireRole("juror", "organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(reviewSchema, req.body);
      const updated = await gateway.saveReview(req.user!, String(req.params.id), body);
      res.json(updated);
    },
  );

  app.post(
    "/api/review/entries/:id/decision",
    auth,
    requireRole("organiser"),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = parseBody(decisionSchema, req.body);
      const updated = await gateway.publishDecision(
        req.user!,
        String(req.params.id),
        body.decision,
      );
      res.json(updated);
    },
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isApiError(err)) {
      res.status(err.status).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    res.status(500).json({
      error: "Internal server error.",
      code: "INTERNAL_ERROR",
    });
  });

  return app;
}
