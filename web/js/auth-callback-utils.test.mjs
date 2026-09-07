import assert from "node:assert/strict";
import { test } from "node:test";

import { hasAuthCallback, parseAuthCallback } from "./auth-callback-utils.mjs";

test("sorgu dizesindeki token okunur", () => {
  assert.deepEqual(parseAuthCallback("?token=abc123", ""), { token: "abc123", error: null });
});

test("fragment'taki token da okunur", () => {
  // Bazi e-posta istemcileri sorgu dizesini fragment'a tasiyor.
  assert.deepEqual(parseAuthCallback("", "#token=abc123"), { token: "abc123", error: null });
});

test("sorgu dizesi fragment'a gore oncelikli", () => {
  assert.equal(parseAuthCallback("?token=sorgu", "#token=fragment").token, "sorgu");
});

test("hata parametresi tasinir", () => {
  assert.equal(parseAuthCallback("?error=expired", "").error, "expired");
});

test("sade ziyaret callback sayilmaz", () => {
  assert.equal(hasAuthCallback("", ""), false);
  assert.equal(hasAuthCallback("?utm_source=mail", ""), false);
});

test("token varsa callback sayilir", () => {
  assert.equal(hasAuthCallback("?token=abc", ""), true);
  assert.equal(hasAuthCallback("", "#token=abc"), true);
});

test("bos girdi cokmez", () => {
  assert.deepEqual(parseAuthCallback(), { token: null, error: null });
});
