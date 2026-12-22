import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { loadConfig } from "../config.js";

/**
 * Trusted server-side CLI to provision a user's role ('student' | 'juror' | 'organiser').
 * Usage:
 *   npm run provision-role -- --email juror@example.org --role juror
 */
async function main() {
  const args = process.argv.slice(2);
  const emailIdx = args.indexOf("--email");
  const roleIdx = args.indexOf("--role");

  const email = emailIdx >= 0 ? args[emailIdx + 1]?.trim().toLowerCase() : "";
  const role = roleIdx >= 0 ? args[roleIdx + 1]?.trim().toLowerCase() : "";

  if (!email || !["student", "juror", "organiser"].includes(role)) {
    console.error("Usage: npm run provision-role -- --email <email> --role <student|juror|organiser>");
    process.exit(1);
  }

  const config = loadConfig();
  if (!config.supabaseServiceRoleKey) {
    console.error("SUPABASE_SERVICE_ROLE_KEY is required in server/.env to provision roles.");
    process.exit(1);
  }

  const admin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: profile, error } = await admin
    .from("profiles")
    .update({ role, updated_at: new Date().toISOString() })
    .eq("email", email)
    .select("id, email, role")
    .maybeSingle();

  if (error) {
    console.error("Failed to update profile role:", error.message);
    process.exit(1);
  }

  if (!profile) {
    console.error(
      `No profile found for ${email}. Ask the user to sign in once via email OTP first, then re-run this script.`,
    );
    process.exit(1);
  }

  await admin.from("audit_logs").insert({
    actor_id: profile.id,
    action: "provision_role",
    target_type: "profile",
    target_id: profile.id,
    metadata: { email: profile.email, role: profile.role },
  });

  console.log(`Updated ${profile.email} to role '${profile.role}'.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
