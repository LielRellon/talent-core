// Central configuration. Reads env with safe defaults. Never logs secrets.
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// repo root is three levels up from server/src/
export const REPO_ROOT = path.resolve(__dirname, "..", "..");

export const config = {
  // --- LLM (Groq) ---
  groqApiKey: process.env.GROQ_API_KEY || "",
  groqBaseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
  model: process.env.AGENT_MODEL || "llama-3.3-70b-versatile",
  fastModel: process.env.AGENT_FAST_MODEL || "llama-3.1-8b-instant",
  // Model choices selectable per run. "auto" starts on the quality model and falls back
  // to the fast model on a rate-limit (429). Others are pinned.
  allowedModelChoices: ["auto", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  defaultModelChoice: process.env.AGENT_MODEL_CHOICE || "auto",

  // --- Storage locations ---
  runsDir: process.env.RUNS_DIR || path.join(REPO_ROOT, "runs"),
  worktreesDir: process.env.WORKTREES_DIR || path.join(REPO_ROOT, ".worktrees"),
  // Durable business state (leads/conversations/jobs/tasks/notifications). File-backed
  // for now; the CRM repository API hides the storage so it can become SQLite/a real DB later.
  dataDir: process.env.DATA_DIR || path.join(REPO_ROOT, "data"),

  // --- Sandbox (Docker) ---
  dockerImage: process.env.AGENT_DOCKER_IMAGE || "node:20-alpine",
  commandTimeoutMs: Number(process.env.AGENT_COMMAND_TIMEOUT_MS || 120000),

  // --- Discovery (Phase B): web_fetch egress policy ---
  // Allow-list of hosts the web_fetch tool may reach (suffix match incl. subdomains).
  // Seeded with legitimate, automation-friendly public job feeds/APIs. Override via env.
  discoveryAllowlist: (
    process.env.DISCOVERY_ALLOWLIST ||
    "remoteok.com,arbeitnow.com,jobicy.com,remotive.com,weworkremotely.com,hn.algolia.com,news.ycombinator.com"
  )
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  fetchTimeoutMs: Number(process.env.DISCOVERY_FETCH_TIMEOUT_MS || 15000),
  maxFetchBytes: Number(process.env.DISCOVERY_MAX_FETCH_BYTES || 100000),
  discoveryUserAgent: process.env.DISCOVERY_USER_AGENT || "TalentCoreBot/0.1 (+https://talentcore.local)",

  // --- Outbound email (Phase C): gated send, draft+approve ---
  // Provider is empty until real transport is wired (SMTP/Postmark/SendGrid). When empty,
  // send_email is fully functional EXCEPT the final transport, which fails closed.
  emailProvider: process.env.EMAIL_PROVIDER || "",
  emailFrom: process.env.EMAIL_FROM || "",
  // SMTP (used when EMAIL_PROVIDER=smtp). For Gmail: host smtp.gmail.com, port 465,
  // user = your address, pass = a Google App Password (NOT your normal login password).
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: Number(process.env.SMTP_PORT || 465),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  // Always-appended AI disclosure (our #1 rule) — added unless the body already discloses.
  emailDisclosure:
    process.env.EMAIL_DISCLOSURE ||
    "— Sent by an AI assistant on behalf of Talent Core. Reply STOP to opt out.",
  // Inbound reply polling (IMAP). Reuses the Gmail SMTP app password by default. Opt-in via
  // IMAP_ENABLED=true. Only replies to threads we started are ingested (see resolveLeadReply).
  imap: {
    enabled: process.env.IMAP_ENABLED === "true",
    host: process.env.IMAP_HOST || "imap.gmail.com",
    port: Number(process.env.IMAP_PORT || 993),
    user: process.env.IMAP_USER || process.env.SMTP_USER || "",
    pass: process.env.IMAP_PASS || process.env.SMTP_PASS || "",
    pollMs: Number(process.env.IMAP_POLL_MS || 120000),
    mailbox: process.env.IMAP_MAILBOX || "INBOX",
  },
  // Where the poller remembers the last-seen UID (so it ingests only new mail, never the backlog).
  imapStatePath: process.env.IMAP_STATE_PATH || path.join(REPO_ROOT, "data", "imap-state.json"),

  // Phase F (selective pre-authorization): recipients send_email may reach WITHOUT a per-send
  // approval when a run opts into "safe auto-approve" mode. Exact addresses or "@domain"
  // suffixes; defaults to your own team/from addresses. Anyone else still requires approval.
  safeEmailRecipients: (
    process.env.SAFE_EMAIL_RECIPIENTS || [process.env.TEAM_EMAIL, process.env.EMAIL_FROM].filter(Boolean).join(",")
  )
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),

  // --- Human escalation (Phase E): notify_human channels ---
  // Recipients are CONFIG-driven (never agent-supplied) so an agent can't message arbitrary
  // numbers/addresses. Each channel is "available" only when its credentials are present;
  // an escalation is always recorded durably even when no channel is live.
  teamEmail: process.env.TEAM_EMAIL || "",
  // Restrict which channels notify_human/escalations actually deliver to (e.g. "discord" to
  // stop team-email copies). Empty = every configured channel. Comma-separated.
  notifyChannels: (process.env.NOTIFY_CHANNELS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
  slackWebhookUrl: process.env.SLACK_WEBHOOK_URL || "",
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || "",
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID || "",
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || "",
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || "",
  twilioFrom: process.env.TWILIO_FROM || "",
  teamPhone: process.env.TEAM_PHONE || "",

  // --- Default bounded-autonomy limits (overridable per run) ---
  defaultLimits: {
    maxIterations: Number(process.env.AGENT_MAX_ITERATIONS || 25),
    maxTokens: Number(process.env.AGENT_MAX_TOKENS || 100000),
    maxWallClockMs: Number(process.env.AGENT_MAX_WALLCLOCK_MS || 300000),
    maxFilesTouched: Number(process.env.AGENT_MAX_FILES || 25),
  },

  // --- Multi-run (Phase D substrate) ---
  // Max concurrent NON-terminal runs. The single-run console drives one at a time; the
  // delegation/orchestration layer (and concurrent live-coding personas) may spawn several.
  maxConcurrentRuns: Number(process.env.MAX_CONCURRENT_RUNS || 4),
  // How many finished runs to retain in memory for status/result queries before the oldest
  // are evicted (the on-disk worktree is left untouched).
  runRetention: Number(process.env.RUN_RETENTION || 100),
  // Persona a delegated job falls back to when no explicit assignment or rule matches
  // (Phase D orchestrator). "sfd" = Senior Fullstack Developer.
  delegationDefaultPersona: process.env.DELEGATION_DEFAULT_PERSONA || "sfd",

  // --- Ops: provider/model failure log (JSONL, appended; for frequency analysis) ---
  modelLogPath: process.env.MODEL_LOG_PATH || path.join(REPO_ROOT, "logs", "model-failures.jsonl"),

  // --- HTTP ---
  httpPort: Number(process.env.AGENT_HTTP_PORT || 8787),

  // --- Live preview (Phase 4) ---
  previewImage: process.env.PREVIEW_IMAGE || "node:20-alpine",
  previewContainerPort: Number(process.env.PREVIEW_CONTAINER_PORT || 3000),
  previewStartTimeoutMs: Number(process.env.PREVIEW_START_TIMEOUT_MS || 30000),
  previewMaxLifetimeMs: Number(process.env.PREVIEW_MAX_LIFETIME_MS || 1800000),
  previewNamePrefix: "talentcore-preview-",

  // Safety cap for read_file (bytes)
  maxReadBytes: Number(process.env.AGENT_MAX_READ_BYTES || 1_000_000),
};
