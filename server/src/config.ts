import "dotenv/config";

export interface ServerConfig {
  port: number;
  supabaseUrl: string;
  supabasePublishableKey: string;
  supabaseServiceRoleKey: string;
  allowedOrigins: string[];
  resendApiKey: string;
  emailFrom: string;
  competitionId: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const supabaseUrl = (env.SUPABASE_URL || "").trim();
  const supabasePublishableKey = (
    env.SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    ""
  ).trim();
  const supabaseServiceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const allowedOrigins = (env.ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const resendApiKey = (env.RESEND_API_KEY || "").trim();
  const emailFrom = (env.EMAIL_FROM || "").trim();
  const port = Number(env.PORT || 4000);
  const competitionId = (env.COMPETITION_ID || "syntaxia-2027").trim();

  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error(
      "Missing required backend configuration: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set.",
    );
  }
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error("Invalid PORT configuration.");
  }

  return {
    port,
    supabaseUrl,
    supabasePublishableKey,
    supabaseServiceRoleKey,
    allowedOrigins,
    resendApiKey,
    emailFrom,
    competitionId,
  };
}
