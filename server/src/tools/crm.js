// CRM tool executors (Phase A, Slice 2). These let a client-facing persona record and
// query business state: leads, conversations, jobs. They are INTERNAL writes (to the local
// data store), never reaching outside the company, so they are not gated. Every call is
// still logged through the dispatch choke point for audit.
//
// Draft mode: outreach logged here is marked `draft: true` and is NEVER sent — sending is a
// gated, human-approved action that arrives in Phase C.

import { getDataStore, LEAD_STATUSES } from "../data/store.js";

// Use an injected store when present (tests), else the process singleton (real runs).
const store = (ctx) => ctx?.store || getDataStore();

export async function crmRecordLead(args, ctx) {
  const lead = store(ctx).leads.create({
    source: args.source,
    name: args.name,
    company: args.company ?? null,
    contact: args.contact ?? null,
    title: args.title ?? null,
    notes: args.notes ?? null,
    tags: Array.isArray(args.tags) ? args.tags : [],
    status: "new",
  });
  return { ok: true, output: { lead } };
}

export async function crmUpdateLead(args, ctx) {
  if (args.status && !LEAD_STATUSES.includes(args.status)) {
    return { ok: false, error: `invalid_status`, detail: `status must be one of: ${LEAD_STATUSES.join(", ")}` };
  }
  const patch = {};
  for (const k of ["status", "notes", "company", "contact", "title"]) {
    if (k in args) patch[k] = args[k];
  }
  if ("tags" in args) patch.tags = Array.isArray(args.tags) ? args.tags : [];
  const lead = store(ctx).leads.update(args.id, patch);
  if (!lead) return { ok: false, error: "lead_not_found" };
  return { ok: true, output: { lead } };
}

export async function crmSearchLeads(args, ctx) {
  const q = (args.query || "").toLowerCase();
  const leads = store(ctx)
    .leads.list((l) => {
      if (args.status && l.status !== args.status) return false;
      if (args.source && l.source !== args.source) return false;
      if (q) {
        const hay = [l.name, l.company, l.title, l.notes, ...(l.tags || [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    // Return a compact view; full detail is available via crm_get_lead.
    .map((l) => ({ id: l.id, name: l.name, company: l.company, status: l.status, source: l.source }));
  return { ok: true, output: { count: leads.length, leads } };
}

export async function crmGetLead(args, ctx) {
  const s = store(ctx);
  const lead = s.leads.get(args.id);
  if (!lead) return { ok: false, error: "lead_not_found" };
  const conversations = s.conversations.list((c) => c.leadId === args.id);
  const jobs = s.jobs.list((j) => j.leadId === args.id);
  return { ok: true, output: { lead, conversations, jobs } };
}

export async function crmLogOutreach(args, ctx) {
  const s = store(ctx);
  const lead = s.leads.get(args.leadId);
  if (!lead) return { ok: false, error: "lead_not_found" };

  let convo;
  if (args.conversationId) {
    convo = s.conversations.get(args.conversationId);
    if (!convo) return { ok: false, error: "conversation_not_found" };
  } else {
    convo = s.conversations.create({
      leadId: args.leadId,
      channel: args.channel,
      subject: args.subject ?? null,
      status: "open",
      messages: [],
    });
  }

  const updated = s.conversations.addMessage(convo.id, {
    direction: "outbound",
    draft: true, // draft mode — not sent until a human approves (Phase C)
    author: ctx?.personaId || "agent",
    channel: args.channel,
    subject: args.subject ?? convo.subject ?? null,
    body: args.body,
  });
  return { ok: true, output: { conversationId: convo.id, conversation: updated } };
}

export async function crmRecordJob(args, ctx) {
  const s = store(ctx);
  const lead = s.leads.get(args.leadId);
  if (!lead) return { ok: false, error: "lead_not_found" };
  const job = s.jobs.create({
    leadId: args.leadId,
    title: args.title,
    description: args.description ?? null,
    status: "proposed", // proposed until a human wins/accepts it
    assignedPersonaId: null,
  });
  return { ok: true, output: { job } };
}

// Exported for the registry/dispatch wiring and for capability mapping.
export const CRM_TOOL_NAMES = [
  "crm_record_lead",
  "crm_update_lead",
  "crm_search_leads",
  "crm_get_lead",
  "crm_log_outreach",
  "crm_record_job",
];

export const CRM_EXECUTORS = {
  crm_record_lead: crmRecordLead,
  crm_update_lead: crmUpdateLead,
  crm_search_leads: crmSearchLeads,
  crm_get_lead: crmGetLead,
  crm_log_outreach: crmLogOutreach,
  crm_record_job: crmRecordJob,
};

// JSON-Schemas for each CRM tool (registry shape). Kept here so the tool surface lives in
// one file; registry.js spreads these into TOOLS.
export const CRM_TOOL_DEFS = {
  crm_record_lead: {
    name: "crm_record_lead",
    description: "Record a new prospective client/employer (lead) in the CRM. Returns the created lead.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", description: "Where the lead came from (e.g. upwork, linkedin, referral, website)." },
        name: { type: "string", description: "Contact or company name." },
        company: { type: "string", description: "Company name, if distinct from name." },
        contact: { type: "string", description: "Email, handle, or other contact detail." },
        title: { type: "string", description: "Contact's role/title." },
        notes: { type: "string", description: "Free-form notes about the lead or opportunity." },
        tags: { type: "array", items: { type: "string" }, description: "Optional labels." },
      },
      required: ["source", "name"],
      additionalProperties: false,
    },
  },
  crm_update_lead: {
    name: "crm_update_lead",
    description: "Update an existing lead's status, notes, contact details, or tags.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Lead id." },
        status: { type: "string", description: "new | qualifying | qualified | contacted | responded | won | lost | archived" },
        notes: { type: "string" },
        company: { type: "string" },
        contact: { type: "string" },
        title: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  crm_search_leads: {
    name: "crm_search_leads",
    description: "Search leads by free-text query and/or filter by status or source. Returns a compact list.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match against name, company, title, notes, tags." },
        status: { type: "string", description: "Filter by exact status." },
        source: { type: "string", description: "Filter by exact source." },
      },
      required: [],
      additionalProperties: false,
    },
  },
  crm_get_lead: {
    name: "crm_get_lead",
    description: "Fetch one lead with its conversations and jobs.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Lead id." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  crm_log_outreach: {
    name: "crm_log_outreach",
    description:
      "Record a DRAFT outbound message to a lead in a conversation thread (creating the thread if needed). " +
      "Draft only — nothing is sent; a human reviews and approves sending later.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "string", description: "Lead this outreach is for." },
        channel: { type: "string", description: "Intended channel (e.g. email, linkedin, slack)." },
        subject: { type: "string", description: "Subject line, if applicable." },
        body: { type: "string", description: "The drafted message body (must disclose it is an AI assistant)." },
        conversationId: { type: "string", description: "Existing conversation to append to; omit to start a new thread." },
      },
      required: ["leadId", "channel", "body"],
      additionalProperties: false,
    },
  },
  crm_record_job: {
    name: "crm_record_job",
    description: "Record a proposed job/opportunity tied to a lead. Status starts as 'proposed'.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "string", description: "Lead this job belongs to." },
        title: { type: "string", description: "Short job/opportunity title." },
        description: { type: "string", description: "Scope/details of the work." },
      },
      required: ["leadId", "title"],
      additionalProperties: false,
    },
  },
};
