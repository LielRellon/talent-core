// Phase A Slice 2: the file-backed business-state store. A tiny JSON-file-per-collection
// repository for the company's durable business state — leads, conversations, jobs, and
// human-escalation notifications — plus an email suppression/opt-out ledger.
//
// The repository API hides the storage, so this can become SQLite/a real DB later without
// touching callers. All operations are SYNCHRONOUS by design: the CRM/email/notify tools use
// them without `await`, and the volumes here are small (local business state, not run events).
//
// Durability model: each collection caches its rows in memory and flushes the whole file on
// every mutation via a write-temp-then-rename, so a crash mid-write can't corrupt the live
// file. A missing or corrupt file degrades to an empty collection rather than throwing.

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";

// Allowed lead pipeline states. crm_update_lead validates incoming status against this list.
export const LEAD_STATUSES = [
  "new",
  "qualifying",
  "qualified",
  "contacted",
  "responded",
  "won",
  "lost",
  "archived",
];

const now = () => new Date().toISOString();
const clone = (v) => (v == null ? v : structuredClone(v));

// Read a JSON array from disk; a missing OR corrupt file degrades to [] rather than throwing.
function loadArray(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Atomic-ish write: write a temp file then rename over the target, so a crash mid-write leaves
// the live file intact (the half-written temp is simply ignored on the next load).
function saveArray(file, rows) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rows, null, 2));
  fs.renameSync(tmp, file);
}

// One JSON-backed table: an in-memory row cache plus flush/lookup helpers over a single file.
function makeTable(dir, name) {
  const file = path.join(dir, `${name}.json`);
  const rows = loadArray(file);
  return {
    rows,
    flush: () => saveArray(file, rows),
    byId: (id) => rows.find((r) => r.id === id),
  };
}

// Generic id-keyed collection. Records get an auto-assigned id + createdAt/updatedAt. Callers
// always receive CLONES, so on-disk state is the single source of truth and cannot be mutated
// behind the repository's back.
function collection(t) {
  return {
    create(obj = {}) {
      const ts = now();
      const record = { ...obj, id: randomUUID(), createdAt: ts, updatedAt: ts };
      t.rows.push(record);
      t.flush();
      return clone(record);
    },
    get(id) {
      const r = t.byId(id);
      return r ? clone(r) : null;
    },
    update(id, patch = {}) {
      const r = t.byId(id);
      if (!r) return null;
      // id and createdAt are immutable; everything else merges; updatedAt always refreshes.
      const { id: _id, createdAt: _createdAt, ...rest } = patch;
      Object.assign(r, rest, { updatedAt: now() });
      t.flush();
      return clone(r);
    },
    list(predicate) {
      const out = typeof predicate === "function" ? t.rows.filter(predicate) : t.rows;
      return out.map(clone);
    },
  };
}

// Conversations are a collection that also carries an ordered, id-stamped message thread.
function conversations(t) {
  const base = collection(t);
  return {
    ...base,
    create(obj = {}) {
      // Always materialize a messages array, even if the caller omits it.
      return base.create({ messages: [], ...obj });
    },
    addMessage(id, msg = {}) {
      const c = t.byId(id);
      if (!c) return null;
      if (!Array.isArray(c.messages)) c.messages = [];
      c.messages.push({ ...msg, id: randomUUID(), createdAt: now() });
      c.updatedAt = now();
      t.flush();
      return clone(c);
    },
  };
}

// Email suppression / opt-out ledger. Addresses are normalized (trim + lowercase) so a lookup
// matches regardless of how the address was cased when added.
function suppressions(dir) {
  const t = makeTable(dir, "suppressions");
  const norm = (a) => String(a || "").trim().toLowerCase();
  return {
    has(address) {
      const a = norm(address);
      return t.rows.some((r) => r.address === a);
    },
    add(address, reason) {
      const a = norm(address);
      const existing = t.rows.find((r) => r.address === a);
      if (existing) return clone(existing);
      const entry = { address: a, reason: reason ?? null, createdAt: now() };
      t.rows.push(entry);
      t.flush();
      return clone(entry);
    },
    list() {
      return t.rows.map(clone);
    },
  };
}

/**
 * Open (creating if needed) a file-backed business-state store rooted at `dir`.
 * @param {string} dir Directory holding the per-collection JSON files.
 */
export function createDataStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return {
    dir,
    leads: collection(makeTable(dir, "leads")),
    conversations: conversations(makeTable(dir, "conversations")),
    jobs: collection(makeTable(dir, "jobs")),
    tasks: collection(makeTable(dir, "tasks")),
    notifications: collection(makeTable(dir, "notifications")),
    suppressions: suppressions(dir),
  };
}

// Process singleton for real runs (tests inject their own store via ctx.store / setDataStore).
let _store = null;

/** The process-wide store, lazily opened at `config.dataDir`. */
export function getDataStore() {
  if (!_store) _store = createDataStore(config.dataDir);
  return _store;
}

/** Replace the singleton (test injection). */
export function setDataStore(store) {
  _store = store;
}

/** Drop the singleton so the next getDataStore() re-opens (test cleanup). */
export function _resetDataStore() {
  _store = null;
}
