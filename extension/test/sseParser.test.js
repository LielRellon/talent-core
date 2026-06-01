// T009: SSE line parser produces ordered events; tracks Last-Event-ID.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSseChunk } from "../src/agent/stream.js";

test("parses two events split across chunks; carries leftover", () => {
  const a = `id: 0\ndata: ${JSON.stringify({ seq: 0, type: "status" })}\n\nid: 1\ndata: ${JSON.stringify({ seq: 1, type: "thought" })}\n\nid: 2\ndata: { "se`;
  const r1 = parseSseChunk(a);
  assert.equal(r1.events.length, 2);
  assert.equal(r1.events[0].id, "0");
  assert.equal(JSON.parse(r1.events[0].data).type, "status");
  assert.equal(r1.events[1].id, "1");
  // continue with rest of frame 2
  const b = r1.leftover + `q": 2, "type": "thought" }\n\n`;
  const r2 = parseSseChunk(b);
  assert.equal(r2.events.length, 1);
  assert.equal(r2.events[0].id, "2");
  assert.equal(JSON.parse(r2.events[0].data).seq, 2);
  assert.equal(r2.leftover, "");
});

test("ignores comments and empty fields", () => {
  const buf = `:heartbeat\n\nid: 5\ndata: {"seq":5}\n\n`;
  const { events } = parseSseChunk(buf);
  assert.equal(events.length, 1);
  assert.equal(events[0].id, "5");
});

test("multi-line data joins with \\n", () => {
  const buf = `data: line-1\ndata: line-2\n\n`;
  const { events } = parseSseChunk(buf);
  assert.equal(events[0].data, "line-1\nline-2");
});
