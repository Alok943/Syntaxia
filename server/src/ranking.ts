import type { AdminEntry, RankedEntry, ReviewScores } from "./types.js";

export interface ReviewRecord {
  jurorId: string;
  clarity: number;
  originality: number;
  feasibility: number;
  impact: number;
  totalScore: number;
  notes: string;
  reviewedAt?: string;
}

/**
 * Evaluates completion, full-precision mean score, and strictly viewer-scoped `myReview`.
 * NEVER falls back to another juror's review when pre-filling a reviewer's scorecard.
 */
export function evaluateEntryReviews(
  assignedJurorIds: string[],
  reviews: ReviewRecord[],
  viewerId: string,
  includeAllReviews: boolean,
) {
  const assignedSet = new Set(assignedJurorIds);
  const eligibleReviews =
    assignedSet.size > 0
      ? reviews.filter((r) => assignedSet.has(r.jurorId))
      : reviews;

  const reviewedIds = new Set(eligibleReviews.map((r) => r.jurorId));
  const missingJurorIds = assignedJurorIds.filter((id) => !reviewedIds.has(id));
  const zeroReviews = eligibleReviews.length === 0;
  const incomplete = assignedSet.size > 0 && missingJurorIds.length > 0;
  const eligibleForRanking =
    assignedSet.size > 0 ? missingJurorIds.length === 0 : eligibleReviews.length > 0;

  const meanScore =
    eligibleReviews.length > 0
      ? eligibleReviews.reduce((sum, r) => sum + r.totalScore, 0) / eligibleReviews.length
      : null;

  const mine = reviews.find((r) => r.jurorId === viewerId) || null;
  const myReview: ReviewScores | null = mine
    ? {
        Clarity: mine.clarity,
        Originality: mine.originality,
        Feasibility: mine.feasibility,
        Impact: mine.impact,
        notes: mine.notes,
      }
    : null;

  return {
    assignedCount: assignedJurorIds.length,
    reviewsCount: eligibleReviews.length,
    zeroReviews,
    incomplete,
    eligibleForRanking,
    meanScore,
    myReview,
    allReviews: includeAllReviews ? eligibleReviews : undefined,
  };
}

/**
 * Ranks entries by full-precision mean of eligible completed reviews.
 * Proposed rule: every assigned juror must score before ranking.
 * Flags ties straddling `finalistCap` for explicit organiser tie-break resolution.
 */
export function rankEntries(entries: AdminEntry[], finalistCap: number): RankedEntry[] {
  const eligible = entries
    .filter((e) => e.status !== "Draft" && e.eligibleForRanking && e.meanScore != null)
    .sort((a, b) => {
      const diff = (b.meanScore ?? 0) - (a.meanScore ?? 0);
      if (Math.abs(diff) > 1e-12) return diff;
      return a.id.localeCompare(b.id);
    });

  // Assign dense competition ranks (1, 1, 3...)
  let currentRank = 0;
  let lastScore: number | null = null;
  const ranked: RankedEntry[] = eligible.map((entry, idx) => {
    const score = entry.meanScore as number;
    if (lastScore === null || Math.abs(score - lastScore) > 1e-12) {
      currentRank = idx + 1;
      lastScore = score;
    }
    return {
      entryId: entry.id,
      team: entry.team,
      title: entry.title,
      category: entry.category,
      status: entry.status,
      meanScore: score,
      rank: currentRank,
      reviewsCount: entry.reviewsCount ?? 0,
      assignedCount: entry.assignedCount ?? 0,
      isTied: false,
      isCutoffTie: false,
      eligibleForRanking: true,
      incomplete: Boolean(entry.incomplete),
      zeroReviews: Boolean(entry.zeroReviews),
      tieBreakReason: entry.tieBreakReason ?? null,
    };
  });

  // Flag ties and cutoff ties (exact score shared across the finalistCap boundary)
  const scoreCounts = new Map<number, number>();
  for (const row of ranked) {
    const key = Number(row.meanScore.toFixed(10));
    scoreCounts.set(key, (scoreCounts.get(key) || 0) + 1);
  }
  const cutoffScore =
    finalistCap > 0 && ranked.length > finalistCap
      ? Number(ranked[finalistCap - 1].meanScore.toFixed(10))
      : null;
  const nextScore =
    finalistCap > 0 && ranked.length > finalistCap
      ? Number(ranked[finalistCap].meanScore.toFixed(10))
      : null;
  const hasCutoffTie = cutoffScore !== null && nextScore !== null && cutoffScore === nextScore;

  for (const row of ranked) {
    const key = Number(row.meanScore.toFixed(10));
    row.isTied = (scoreCounts.get(key) || 0) > 1;
    row.isCutoffTie = hasCutoffTie && key === cutoffScore;
  }

  return ranked;
}

export function computeEffectiveWindowStatus(settings: {
  closed: boolean;
  opensAt?: string;
  closesAt?: string;
}, nowMs = Date.now()): "not_open" | "open" | "closed" {
  if (settings.closed) return "closed";
  if (settings.opensAt && nowMs < Date.parse(settings.opensAt)) return "not_open";
  if (settings.closesAt && nowMs > Date.parse(settings.closesAt)) return "closed";
  return "open";
}
