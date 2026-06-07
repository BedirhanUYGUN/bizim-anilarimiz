import assert from "node:assert/strict";
import { test } from "node:test";

import { getAuthLandingRedirect } from "./auth-callback-utils.mjs";

test("routes password recovery callbacks to reset-password", () => {
  assert.equal(
    getAuthLandingRedirect("", "#access_token=abc&refresh_token=def&type=recovery"),
    "/reset-password#access_token=abc&refresh_token=def&type=recovery",
  );
});

test("routes signup confirmation callbacks to auth-confirm", () => {
  assert.equal(
    getAuthLandingRedirect("?code=abc&type=signup", ""),
    "/auth-confirm?code=abc&type=signup",
  );
});

test("does not route ordinary landing page visits", () => {
  assert.equal(getAuthLandingRedirect("", ""), null);
});
