import { Resend } from "resend";
import type { ServerConfig } from "./config.js";
import type { EmailService } from "./types.js";

export function createResendEmailService(config: ServerConfig): EmailService {
  const client = config.resendApiKey ? new Resend(config.resendApiKey) : null;

  return {
    async sendNotification({ to, subject, html, text }) {
      if (!client || !config.emailFrom) {
        return {
          sent: false,
          skippedReason: "RESEND_API_KEY or EMAIL_FROM is not configured.",
        };
      }

      const { error } = await client.emails.send({
        from: config.emailFrom,
        to,
        subject,
        html,
        text,
      });

      if (error) {
        throw new Error(`Resend delivery failed: ${error.message}`);
      }

      return { sent: true };
    },
  };
}
