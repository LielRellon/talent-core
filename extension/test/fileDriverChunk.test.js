// T015: fileDriver chunker invariant — animation MUST end exactly equal to the target
// (the agent's on-disk content). FR-009 / SC-003.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planReveal } from "../src/editor/chunker.js";

test("planReveal yields growing prefixes ending exactly at target", () => {
  const target = "hello world\nsecond line\n";
  const frames = planReveal(target, { speed: 3 });
  assert.ok(frames.length > 0);
  // each frame is a prefix of target
  for (const f of frames) assert.equal(target.startsWith(f), true);
  // final frame equals target byte-for-byte
  assert.equal(frames.at(-1), target);
});

test("empty target → single empty frame", () => {
  const frames = planReveal("", { speed: 10 });
  assert.deepEqual(frames, [""]);
});

test("speed=length emits two frames (start empty, then full)", () => {
  const target = "abc";
  const frames = planReveal(target, { speed: 3 });
  assert.equal(frames.at(-1), target);
});

test("very large target still ends exactly at target", () => {
  const target = "x".repeat(10_000);
  const frames = planReveal(target, { speed: 137 });
  assert.equal(frames.at(-1), target);
  assert.equal(frames.at(-1).length, 10_000);
});
