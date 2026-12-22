import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createResendEmailService } from "./email.js";
import { SupabaseDataGateway } from "./supabaseGateway.js";

const config = loadConfig();
const gateway = new SupabaseDataGateway(config);
const emailService = createResendEmailService(config);

const app = createApp({
  allowedOrigins: config.allowedOrigins,
  gateway,
  emailService,
});

app.listen(config.port, () => {
  console.log(`Syntaxia API listening on port ${config.port}`);
});
