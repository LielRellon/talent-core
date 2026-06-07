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
  // Placeholder for real providers (smtp/postmark/sendgrid) — added when credentials exist.
  return {
    configured: true,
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
