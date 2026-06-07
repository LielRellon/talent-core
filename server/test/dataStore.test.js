// Phase A Slice 2: the file-backed business-state store.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDataStore } from "../src/data/store.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "data-"));

test("leads: create assigns id + timestamps; get/list/update work", () => {
  const s = createDataStore(tmp());
  const lead = s.leads.create({ source: "upwork", name: "Acme", status: "new" });
  assert.ok(lead.id, "id assigned");
  assert.ok(lead.createdAt && lead.updatedAt, "timestamps assigned");
  assert.equal(s.leads.get(lead.id).name, "Acme");
  const upd = s.leads.update(lead.id, { status: "qualified" });
  assert.equal(upd.status, "qualified");
  assert.equal(s.leads.list().length, 1);
});

test("update cannot overwrite id/createdAt; missing id returns null", () => {
  const s = createDataStore(tmp());
  const lead = s.leads.create({ source: "x", name: "Y" });
  const upd = s.leads.update(lead.id, { id: "hacked", createdAt: "1999", notes: "n" });
  assert.equal(upd.id, lead.id);
  assert.equal(upd.createdAt, lead.createdAt);
  assert.equal(upd.notes, "n");
  assert.equal(s.leads.update("nope", { notes: "x" }), null);
});

test("list accepts a predicate filter", () => {
  const s = createDataStore(tmp());
  s.leads.create({ source: "a", name: "1", status: "new" });
  s.leads.create({ source: "b", name: "2", status: "won" });
  assert.equal(s.leads.list((l) => l.status === "won").length, 1);
});

test("conversations.addMessage appends ordered, id-stamped messages", () => {
  const s = createDataStore(tmp());
  const c = s.conversations.create({ leadId: "l1", channel: "email", messages: [] });
  s.conversations.addMessage(c.id, { direction: "outbound", body: "hi" });
  const after = s.conversations.addMessage(c.id, { direction: "inbound", body: "hello" });
  assert.equal(after.messages.length, 2);
  assert.equal(after.messages[0].body, "hi");
  assert.ok(after.messages[0].id && after.messages[0].createdAt);
  assert.equal(s.conversations.addMessage("missing", {}), null);
});

test("data persists across store instances on the same dir", () => {
  const dir = tmp();
  const a = createDataStore(dir);
  const lead = a.leads.create({ source: "x", name: "Persist" });
  const b = createDataStore(dir);
  assert.equal(b.leads.get(lead.id).name, "Persist");
});

test("a corrupt collection file degrades to empty rather than crashing", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "leads.json"), "{ not json");
  const s = createDataStore(dir);
  assert.deepEqual(s.leads.list(), []);
});
