/**
 * @fileoverview Isolated interview walkthrough. One in-memory store, three role-scoped service
 * containers. Never touches localStorage, IndexedDB, Supabase or the API. Role scoping and
 * publication rules follow server/src/supabaseGateway.ts and the Step 8 migration.
 */

import { createDemoServices } from "./demoAdapter.js";
import { buildSamplePdf } from "./samplePdf.js";
import { ServiceError } from "./types.js";

const DAY = 86_400_000;

export const WALKTHROUGH_ENTRY_ID = "SX-SAMPLE01";
export const WALKTHROUGH_USERS = {
  student: {
    userId: "sample-student",
    email: "nila.student@example.org",
    role: "student",
    name: "Nila Kapoor",
  },
  juror: {
    userId: "sample-juror-1",
    email: "anika.juror@example.org",
    role: "juror",
    name: "Anika Rao",
  },
  organiser: {
    userId: "sample-organiser",
    email: "dev.organiser@example.org",
    role: "organiser",
    name: "Dev Malhotra",
  },
};
const J1 = WALKTHROUGH_USERS.juror.userId;
const J2 = "sample-juror-2";

const score = (Clarity, Originality, Feasibility, Impact, notes) => ({
  Clarity,
  Originality,
  Feasibility,
  Impact,
  notes,
});

function createFixtures(now) {
  const iso = (days) => new Date(now + days * DAY).toISOString();
  const rows = [
    {
      team: "HydroSense",
      email: WALKTHROUGH_USERS.student.email,
      lead: "Nila Kapoor",
      members: "Aarav Jain, Zoya Khan",
      category: "School",
      institution: "Sample Public School",
      city: "Gurgaon",
      title: "Greywater reuse for school gardens",
      problem: "Handwash stations send thousands of litres of usable water into drains each week.",
      solution: "A gravity-fed sand and charcoal filter with a low-cost turbidity sensor routes safe greywater to garden beds.",
      assignedJurorIds: [J1],
      reviewsByJuror: {},
    },
    {
      team: "SunLoop Energy",
      lead: "Riya Verma",
      members: "Arjun Rao",
      category: "College",
      institution: "Sample Institute of Technology",
      city: "Delhi",
      title: "Passive solar water purifier",
      problem: "Rural clusters depend on brackish drinking water.",
      solution: "A dual-stage solar still with ceramic polishing and no moving parts.",
      status: "Attendance confirmed",
      assignedJurorIds: [J1, J2],
      reviewsByJuror: {
        [J1]: score(19, 23, 22, 28, "Strong field validation."),
        [J2]: score(18, 22, 23, 27, "Affordable bill of materials."),
      },
      stallCode: "A-04",
      pitchSlot: "Day 1 · 10:30 IST",
    },
    {
      team: "BrightBraille",
      lead: "Kavya Iyer",
      members: "Rohan Das",
      category: "School",
      institution: "Sample Senior Secondary School",
      city: "Chennai",
      title: "Refreshable braille flashcards",
      problem: "Classroom braille materials are expensive and quickly out of date.",
      solution: "A reusable magnetic pin card that teachers update from a phone.",
      status: "Attendance confirmed",
      assignedJurorIds: [J1, J2],
      reviewsByJuror: {
        [J1]: score(18, 23, 21, 28, "Clear user testing."),
        [J2]: score(18, 22, 21, 27, "Ready for a classroom pilot."),
      },
      stallCode: "A-05",
      pitchSlot: "Day 1 · 10:50 IST",
    },
    {
      team: "CropWatch",
      lead: "Harpreet Gill",
      members: "",
      category: "College",
      institution: "Sample Agricultural University",
      city: "Ludhiana",
      title: "Leaf disease alerts by SMS",
      problem: "Small farms often spot blight after it has spread.",
      solution: "A shared field camera sends simple local-language alerts to basic phones.",
      status: "Shortlisted",
      assignedJurorIds: [J1],
      reviewsByJuror: { [J1]: score(18, 21, 22, 26, "Useful without a smartphone.") },
    },
    {
      team: "GridPulse",
      lead: "Kabir Patel",
      members: "Sana Ali",
      category: "School",
      institution: "Sample Model School",
      city: "Jaipur",
      title: "Rooftop solar fault detector",
      problem: "Silent failures reduce rooftop solar output for months.",
      solution: "A clip-on current sensor that alerts building caretakers.",
      assignedJurorIds: [J1, J2],
      reviewsByJuror: {
        [J1]: score(16, 18, 19, 23, "Prototype works. Needs cost detail."),
        [J2]: score(16, 18, 19, 23, "Good maintenance plan."),
      },
    },
    {
      team: "SafePath Maps",
      lead: "Meera Nair",
      members: "Joel Thomas",
      category: "College",
      institution: "Sample College of Engineering",
      city: "Vellore",
      title: "Accessible footpath audit",
      problem: "Broken kerb ramps go unreported across campuses.",
      solution: "A phone mount records vibration and maps barriers for wheelchair users.",
      assignedJurorIds: [J1, J2],
      reviewsByJuror: {
        [J1]: score(15, 19, 18, 24, "High community value."),
        [J2]: score(16, 18, 20, 22, "Mapping method is sound."),
      },
    },
    {
      team: "SoilCraft",
      lead: "Ishaan Roy",
      members: "Diya Sen",
      category: "School",
      institution: "Sample Vidyalaya",
      city: "Kota",
      title: "Biochar moisture pellets",
      problem: "Sandy plots lose irrigation water within hours.",
      solution: "Crop-waste biochar pellets hold moisture around roots.",
      assignedJurorIds: [J1, J2],
      reviewsByJuror: { [J1]: score(16, 20, 19, 24, "Promising early trial.") },
    },
    {
      team: "MediCarry",
      lead: "Farah Sheikh",
      members: "",
      category: "College",
      institution: "Sample School of Design",
      city: "Pune",
      title: "Cool box for vaccine visits",
      problem: "Last-mile health workers lose doses to heat.",
      solution: "A reusable evaporative carrier with a temperature strip.",
      assignedJurorIds: [],
      reviewsByJuror: {},
    },
    {
      team: "QuickQueue",
      lead: "Aditya Bose",
      members: "",
      category: "College",
      institution: "Sample Commerce College",
      city: "Kolkata",
      title: "Canteen queue estimator",
      problem: "Students skip meals when queues are long.",
      solution: "A counter display that estimates waiting time.",
      status: "Not selected",
      assignedJurorIds: [J2],
      reviewsByJuror: { [J2]: score(14, 13, 18, 16, "Narrow impact beyond one campus.") },
    },
    {
      team: "Draft Builders",
      lead: "Neha Das",
      members: "",
      category: "School",
      institution: "Sample Modern School",
      city: "Noida",
      title: "Work in progress",
      problem: "Draft problem statement",
      solution: "",
      status: "Draft",
    },
  ];

  const entries = rows.map((row, i) => {
    const id = `SX-SAMPLE${String(i + 1).padStart(2, "0")}`;
    const draft = row.status === "Draft";
    return {
      id,
      email: `team${i + 1}@example.org`,
      status: "Submitted",
      ...row,
      fileId: draft ? "" : `deck-${id}`,
      file: draft ? "" : `sample-${row.team.toLowerCase().replace(/\W+/g, "-")}.pdf`,
      submitted: draft ? null : iso(-10 - i),
      updatedAt: iso(-10 - i),
      version: 2,
    };
  });

  return {
    entries,
    syntaxia_demo_jurors: [
      { id: J1, email: WALKTHROUGH_USERS.juror.email, name: "Anika Rao (sample)" },
      { id: J2, email: "kabir.juror@example.org", name: "Kabir Sethi (sample)" },
    ],
    // Rolling sample window: always open, always in a valid order. Five places make ties visible.
    syntaxia_demo_settings: {
      id: "sample-edition",
      closed: false,
      finalistCap: 5,
      opensAt: iso(-45),
      closesAt: iso(14),
      reviewEnd: iso(35),
      finaleStart: iso(56),
      finaleEnd: iso(57),
    },
    messages: [
      {
        id: "sample-enquiry-1",
        email: "teacher@example.org",
        message: "Can two teams from the same school enter with different projects?",
        createdAt: iso(-2),
        status: "new",
      },
    ],
  };
}

const deny = (message = "This action is not available to this role.") =>
  Promise.reject(new ServiceError("FORBIDDEN", message, false));

/** Keeps the service shape, but refuses every method the role is not explicitly given. */
function allow(base, allowed) {
  return Object.fromEntries(
    Object.keys(base).map((key) => [
      key,
      allowed[key] === true ? base[key].bind(base) : allowed[key] || (() => deny()),
    ]),
  );
}

/**
 * @param {{ now?: number }} [options]
 * @returns {{ services: Record<"student" | "juror" | "organiser", import("./contracts.js").AppServices> }}
 */
export function createWalkthrough({ now = Date.now() } = {}) {
  const store = new Map();
  const files = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, String(value)),
    removeItem: (key) => void store.delete(key),
  };
  const readEntries = () => JSON.parse(store.get("entries"));
  const writeEntries = (rows) => store.set("entries", JSON.stringify(rows));

  for (const [key, value] of Object.entries(createFixtures(now))) {
    store.set(key, JSON.stringify(value));
  }
  store.set("session", WALKTHROUGH_USERS.student.email);
  for (const e of readEntries()) {
    if (!e.fileId) continue;
    const pdf = buildSamplePdf([
      { title: e.team, body: e.title },
      { title: "The problem", body: e.problem },
      { title: "Our solution", body: e.solution },
    ]);
    files.set(e.fileId, new File([pdf], e.file, { type: "application/pdf" }));
  }

  const base = createDemoServices({
    storage,
    files: {
      get: async (key) => files.get(key),
      put: () => deny("File uploads are disabled in the sample walkthrough."),
    },
  });

  function staffList(user) {
    const isJuror = user.role === "juror";
    return base.entries.listReviewEntries().then((rows) =>
      rows
        .filter((e) => !isJuror || e.assignedJurorIds?.includes(user.userId))
        .map(({ reviewsByJuror = {}, tieBreakReason, assignedJurorIds, ...e }) => {
          const mine = reviewsByJuror[user.userId] || null;
          if (!isJuror) return { ...e, assignedJurorIds, tieBreakReason, review: mine };
          const own = mine
            ? mine.Clarity + mine.Originality + mine.Feasibility + mine.Impact
            : null;
          return {
            ...e,
            review: mine,
            score: own,
            meanScore: own,
            assignedCount: 1,
            reviewsCount: mine ? 1 : 0,
            zeroReviews: !mine,
            incomplete: !mine,
            eligibleForRanking: Boolean(mine),
          };
        }),
    );
  }

  async function staffEntry(user, id) {
    const found = (await staffList(user)).find((e) => e.id === id);
    if (!found) throw new ServiceError("FORBIDDEN", "Entry not found or not assigned to you.", false);
    return found;
  }

  async function saveReview(user, id, review) {
    await staffEntry(user, id);
    const clean = { notes: String(review?.notes || "") };
    const { rubric } = await base.settings.getSettings();
    for (const { key, max } of rubric) {
      const value = Number(review?.[key]);
      if (!Number.isInteger(value) || value < 0 || value > max) {
        throw new ServiceError("VALIDATION_ERROR", `${key} must be a whole number from 0 to ${max}.`, false);
      }
      clean[key] = value;
    }
    writeEntries(
      readEntries().map((e) =>
        e.id === id
          ? { ...e, reviewsByJuror: { ...e.reviewsByJuror, [user.userId]: clean } }
          : e,
      ),
    );
    return staffEntry(user, id);
  }

  async function publishDecision(user, id, decision, tieBreakReason) {
    const entry = await staffEntry(user, id);
    if (!entry.eligibleForRanking) {
      throw new ServiceError(
        "INCOMPLETE_REVIEWS",
        `Complete all required reviews for ${entry.team} before publishing a decision.`,
        false,
      );
    }
    await base.entries.publishDecision(id, decision, tieBreakReason?.trim());
    return staffEntry(user, id);
  }

  const publishedBatches = new Map();
  async function publishBatch(user, { idempotencyKey, decisions }) {
    if (publishedBatches.has(idempotencyKey)) {
      return { ...publishedBatches.get(idempotencyKey), replayed: true };
    }
    const { ranked } = await base.entries.getRankingPreview();
    const unresolved = decisions.find(
      (d) =>
        ranked.find((r) => r.entryId === d.entryId)?.isCutoffTie && !d.tieBreakReason?.trim(),
    );
    if (unresolved) {
      throw new ServiceError(
        "VALIDATION_ERROR",
        "Give a tie-break reason for each entry tied at the cutoff.",
        false,
      );
    }
    const before = readEntries();
    try {
      for (const d of decisions) {
        await publishDecision(user, d.entryId, d.decision, d.tieBreakReason);
      }
    } catch (err) {
      writeEntries(before);
      throw err;
    }
    const shortlisted = decisions.filter((d) => d.decision === "Shortlisted").length;
    const result = {
      replayed: false,
      batchId: crypto.randomUUID(),
      summary: {
        total: decisions.length,
        shortlisted,
        notSelected: decisions.length - shortlisted,
      },
      publishedAt: new Date().toISOString(),
    };
    publishedBatches.set(idempotencyKey, result);
    return result;
  }

  function forRole(role) {
    const user = WALKTHROUGH_USERS[role];
    const organiser = role === "organiser";
    const staff = role !== "student";

    async function readDeck(fileId, fallbackName) {
      const rows = staff ? await staffList(user) : [await base.entries.getMyEntry()];
      if (!rows.some((e) => e.fileId === fileId)) {
        throw new ServiceError("FORBIDDEN", "You do not have access to this deck.", false);
      }
      return base.decks.downloadDeck(fileId, fallbackName);
    }

    const staffMethods = {
      listReviewEntries: () => staffList(user),
      saveReview: (id, review) => saveReview(user, id, review),
    };
    const organiserMethods = {
      getOverviewCounts: true,
      listJurors: true,
      getRankingPreview: true,
      listTeams: true,
      updateTeamMetadata: true,
      releaseWinners: true,
      getPublicWinners: true,
      assignJurors: async (id, ids) => {
        await base.entries.assignJurors(id, ids);
        return staffEntry(user, id);
      },
      updateFinalist: async (id, patch) => {
        await base.entries.updateFinalist(id, patch);
        return staffEntry(user, id);
      },
      publishDecision: (id, decision, reason) => publishDecision(user, id, decision, reason),
      publishShortlistBatch: (batch) => publishBatch(user, batch),
      exportCsv: async (kind) => {
        const result = await base.entries.exportCsv(kind);
        return { ...result, fileName: `SAMPLE-${result.fileName}` };
      },
    };

    return {
      mode: "walkthrough",
      configError: null,
      auth: allow(base.auth, {
        getSession: async () => user,
        subscribe: () => () => {},
      }),
      entries: allow(
        base.entries,
        staff
          ? { ...staffMethods, ...(organiser ? organiserMethods : {}) }
          : {
              getMyEntry: true,
              respondAttendance: true,
              confirmAttendance: true,
              listInvitations: true,
            },
      ),
      decks: allow(base.decks, { downloadDeck: readDeck, previewDeck: readDeck }),
      settings: allow(base.settings, {
        getSettings: true,
        ...(organiser ? { setSubmissionsClosed: true, updateSettings: true } : {}),
      }),
      enquiries: allow(
        base.enquiries,
        organiser ? { listEnquiries: true, updateEnquiryStatus: true } : {},
      ),
    };
  }

  return {
    services: {
      student: forRole("student"),
      juror: forRole("juror"),
      organiser: forRole("organiser"),
    },
  };
}
