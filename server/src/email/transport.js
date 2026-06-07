// Email transport (Phase C). Deliberately pluggable: the send_email tool depends only on a
// transport with `async send({ to, from, subject, body }) => { id }`. Until a real provider
// (SMTP / Postmark / SendGrid) is configured, the default transport FAILS CLOSED — so the
// gated draft+approve flow is fully testable now, and nothing can actually leave the building
// until you wire real credentials + domain auth (SPF/DKIM/DMARC).

import { randomUUID } from "node:crypto";
import { config } from "../config.js";

class TransportNotConfiguredError extends Error {
  constructor() {
    super("email_transport_not_configured");
    this.code = "email_transport_not_configured";
  }
}

/** Build a transport from config. Real providers get wired here later. */
export function createEmailTransport(cfg = config) {
  if (!cfg.emailProvider) {
    return {
      configured: false,
      async send() {
        throw new TransportNotConfiguredError();
      },
    };
  }
  // Dry-run transport for testing/demos: accepts the send without contacting any provider.
  // The send is still recorded in the conversation thread by the send_email tool, so you can
  // see exactly what would have gone out. Set EMAIL_PROVIDER=console to use it.
  if (cfg.emailProvider === "console") {
    return {
      configured: true,
      async send({ to, subject }) {
        return { id: `console_${randomUUID().slice(0, 8)}`, to, subject, delivered: false, dryRun: true };
      },
    };
  }
  // Real SMTP (e.g. Gmail). EMAIL_PROVIDER=smtp + SMTP_HOST/PORT/USER/PASS. nodemailer is
  // imported lazily so this module stays loadable on machines where it isn't installed.
  if (cfg.emailProvider === "smtp") {
    const configured = Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass);
    let tx = null;
    return {
      configured,
      async send({ to, from, subject, body }) {
        if (!configured) throw new TransportNotConfiguredError();
        if (!tx) {
          const { default: nodemailer } = await import("nodemailer");
          tx = nodemailer.createTransport({
            host: cfg.smtpHost,
            port: cfg.smtpPort,
            secure: cfg.smtpPort === 465, // 465 = implicit TLS; 587 = STARTTLS
            auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
          });
        }
        const info = await tx.sendMail({ from: from || cfg.smtpUser, to, subject, text: body });
        return { id: info.messageId, accepted: info.accepted };
      },
    };
  }

  // Unknown provider value — fail closed rather than silently dropping mail.
  return {
    configured: false,
    async send() {
      const e = new Error("email_provider_not_implemented");
      e.code = "email_provider_not_implemented";
      throw e;
    },
  };
}

let _default = null;
export function getEmailTransport() {
  if (!_default) _default = createEmailTransport(config);
  return _default;
}
/** Test helper: inject a transport (e.g. a recording stub). */
export function setEmailTransport(t) {
  _default = t;
}
/** Test helper: clear the singleton. */
export function _resetEmailTransport() {
  _default = null;
}
