import test from "node:test";
import assert from "node:assert/strict";
import { journalTitle, linkStatusText, money, readToken, shareUrl, unwrap } from "./mentorView.mjs";

test("money and titles", () => {
  assert.equal(money(-1234.5, "INR"), "-₹1,234.5");
  assert.equal(money(50, "USD"), "$50");
  assert.equal(money(null, "USD"), "—");
  assert.equal(journalTitle("Sourav"), "Sourav's trading journal");
  assert.equal(journalTitle("James"), "James' trading journal");
});

test("link status", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  assert.equal(linkStatusText({ status: "revoked" }, now), "Revoked");
  assert.equal(linkStatusText({ status: "active", expiresAt: "2026-11-01T00:00:00Z" }, now), "Expired");
  assert.equal(linkStatusText({ status: "active", viewCount: 1, expiresAt: "2026-12-30T00:00:00Z" }, now), "Active · 1 view · expires 30 Dec 2026");
});

test("share url: web uses this site, app uses the server's link", () => {
  const created = { path: "/mentor?t=abc", url: "https://app.edgecipline.com/mentor?t=abc" };
  assert.equal(shareUrl(created, { origin: "http://localhost:3000" }), "http://localhost:3000/mentor?t=abc");
  assert.equal(shareUrl(created, { origin: "capacitor://localhost", isNative: true }), "https://app.edgecipline.com/mentor?t=abc");
});

test("token and envelope", () => {
  assert.equal(readToken("?t=abc123"), "abc123");
  assert.equal(readToken(""), "");
  assert.deepEqual(unwrap({ success: true, data: { a: 1 } }), { a: 1 });
  assert.deepEqual(unwrap({ a: 1 }), { a: 1 });
});
