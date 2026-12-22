/**
 * @fileoverview Service container factory with fail-closed behavior when live mode is configured
 * without complete backend credentials.
 */

import { createDemoServices } from "./demoAdapter.js";
import { createLiveServices } from "./liveAdapter.js";
import { ServiceError } from "./types.js";

/**
 * Creates a fail-closed service container that refuses all data/auth operations when required
 * production configuration is missing. Never falls back to localStorage/demo mode.
 * @param {string} reason
 * @returns {import("./contracts.js").AppServices}
 */
export function createFailClosedServices(reason) {
  const fail = () => {
    throw new ServiceError("CONFIG_MISSING", reason, false);
  };
  const rejectAsync = async () => fail();

  return {
    mode: "unconfigured",
    configError: reason,
    auth: {
      getSession: async () => null,
      subscribe: () => () => {},
      requestOtp: rejectAsync,
      verifyOtp: rejectAsync,
      signOut: rejectAsync,
    },
    entries: {
      getMyEntry: rejectAsync,
      saveDraft: rejectAsync,
      submitEntry: rejectAsync,
      confirmAttendance: rejectAsync,
      listReviewEntries: rejectAsync,
      saveReview: rejectAsync,
      publishDecision: rejectAsync,
    },
    decks: {
      validateFile: fail,
      uploadDeck: rejectAsync,
      downloadDeck: rejectAsync,
    },
    settings: {
      getSettings: rejectAsync,
      setSubmissionsClosed: rejectAsync,
    },
    enquiries: {
      submitEnquiry: rejectAsync,
      listEnquiries: rejectAsync,
    },
  };
}

/**
 * Resolves the active service container from environment configuration.
 * - Demo mode is used when demo is not disabled and live mode is not requested.
 * - If demo is disabled or live mode is requested without complete configuration, fails closed.
 * @param {Record<string, string | boolean | undefined>} [env]
 * @returns {import("./contracts.js").AppServices}
 */
export function createServices(env = import.meta.env) {
  const appMode = String(env?.VITE_APP_MODE || "").trim().toLowerCase();
  const disableDemo = String(env?.VITE_DISABLE_DEMO || "").trim().toLowerCase() === "true";
  const supabaseUrl = String(env?.VITE_SUPABASE_URL || "").trim();
  const supabasePublishableKey = String(
    env?.VITE_SUPABASE_PUBLISHABLE_KEY || env?.VITE_SUPABASE_ANON_KEY || "",
  ).trim();
  const apiBaseUrl = String(env?.VITE_API_BASE_URL || "").trim();

  const anyLiveVarSet = Boolean(supabaseUrl || supabasePublishableKey || apiBaseUrl);
  const allLiveVarsSet = Boolean(supabaseUrl && supabasePublishableKey && apiBaseUrl);
  const requestsLiveMode =
    disableDemo || appMode === "live" || appMode === "production" || anyLiveVarSet;

  if (requestsLiveMode) {
    if (!allLiveVarsSet) {
      return createFailClosedServices(
        "Backend configuration is missing or incomplete. Set VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, and VITE_API_BASE_URL for live mode.",
      );
    }
    return createLiveServices({
      supabaseUrl,
      supabasePublishableKey,
      apiBaseUrl,
    });
  }

  return createDemoServices();
}

export const services = createServices();
export * from "./types.js";
export * from "./contracts.js";
