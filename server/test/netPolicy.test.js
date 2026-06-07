// Phase B: web_fetch egress policy (allow-list + SSRF defense).
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyUrl, isPrivateHost, parseAllowlist } from "../src/safety/netPolicy.js";

const ALLOW = ["remoteok.com", "arbeitnow.com"];

test("allows an https URL on an allow-listed host (and subdomains)", () => {
  assert.equal(classifyUrl("https://remoteok.com/api", ALLOW).ok, true);
  assert.equal(classifyUrl("https://api.remoteok.com/v1/jobs", ALLOW).ok, true);
  assert.equal(classifyUrl("http://arbeitnow.com/api/job-board-api", ALLOW).ok, true);
});

test("refuses a host that is not on the allow-list", () => {
  assert.deepEqual(classifyUrl("https://evil.example.com", ALLOW), { ok: false, reason: "not_allowlisted" });
  // a host that merely contains an allowed name as a substring is NOT allowed
  assert.equal(classifyUrl("https://remoteok.com.evil.com", ALLOW).ok, false);
});

test("refuses non-http(s) schemes and invalid URLs", () => {
  assert.equal(classifyUrl("ftp://remoteok.com/x", ALLOW).reason, "bad_scheme");
  assert.equal(classifyUrl("file:///etc/passwd", ALLOW).reason, "bad_scheme");
  assert.equal(classifyUrl("not a url", ALLOW).reason, "invalid_url");
});

test("refuses private / loopback / link-local hosts even if somehow allow-listed", () => {
  const all = ["localhost", "127.0.0.1", "10.0.0.5", "192.168.1.10", "172.16.0.1", "169.254.169.254"];
  for (const h of all) {
    assert.equal(classifyUrl(`http://${h}/`, [...ALLOW, h]).reason, "private_host", `${h} must be private`);
  }
});

test("isPrivateHost covers IPv4 ranges, localhost, and IPv6 local", () => {
  for (const h of ["localhost", "x.localhost", "0.0.0.0", "127.0.0.1", "10.1.2.3", "172.31.255.1", "192.168.0.1", "169.254.0.1", "::1", "fe80::1", "fc00::1"]) {
    assert.equal(isPrivateHost(h), true, `${h} should be private`);
  }
  for (const h of ["remoteok.com", "8.8.8.8", "172.32.0.1", "11.0.0.1"]) {
    assert.equal(isPrivateHost(h), false, `${h} should be public`);
  }
});

test("empty allow-list refuses everything", () => {
  assert.equal(classifyUrl("https://remoteok.com", []).reason, "no_allowlist");
});

test("parseAllowlist accepts arrays and comma strings, lowercased/trimmed", () => {
  assert.deepEqual(parseAllowlist("A.com, B.com ,, c.com"), ["a.com", "b.com", "c.com"]);
  assert.deepEqual(parseAllowlist(["X.com"]), ["x.com"]);
});
