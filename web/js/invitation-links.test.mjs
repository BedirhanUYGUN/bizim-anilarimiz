import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

const moduleUrl = new URL("./invitation-links.mjs", import.meta.url);
const links = existsSync(moduleUrl) ? await import(moduleUrl) : {};
const pageUrl = new URL("./invite-page.mjs", import.meta.url);
const page = existsSync(pageUrl) ? await import(pageUrl) : {};
const policyUrl = new URL("./password-policy.mjs", import.meta.url);
const policy = existsSync(policyUrl) ? await import(policyUrl) : {};
const now = 1_800_000_000_000;
const href = "https://bizimanilarimiz.example.com/invite#code=ABCDE12345";

test("the invitation landing accepts only canonical exact paths and fragment code", () => {
  assert.equal(typeof links.parseInvitationLocation, "function");
  for (const path of ["invite", "invite.html"]) {
    assert.deepEqual(links.parseInvitationLocation(href.replace("/invite#", `/${path}#`), now), { status: "valid", code: "ABCDE12345", expiresAt: null });
  }
  for (const invalid of [href.replace(".com/", ".com.evil.test/"), href.replace("https:", "http:"), href.replace("#", "?"), `${href}&code=ZYXWV98765`, `${href}&token=secret`, href.replace("/invite#", "/other#")]) {
    assert.equal(links.parseInvitationLocation(invalid, now), null);
  }
});
test("landing distinguishes expired invitations without opening any app", () => {
  assert.equal(typeof links.parseInvitationLocation, "function");
  assert.deepEqual(links.parseInvitationLocation(`${href}&expires=${now}`, now), { status: "expired" });
});
test("web new passwords use the same Unicode and bcrypt byte boundary", () => {
  assert.equal(typeof policy.newPasswordError, "function");
  assert.ok(policy.newPasswordError("1234567"));
  assert.equal(policy.newPasswordError("12345678"), null);
  assert.equal(policy.newPasswordError("ü".repeat(36)), null);
  assert.ok(policy.newPasswordError("ü".repeat(37)));
  assert.ok(policy.newPasswordError("😀".repeat(4)));
});

function documentFixture() {
  const nodes = {};
  for (const id of ["invite-status", "invite-details", "invite-code", "copy-code", "open-app", "test-build-note"]) {
    nodes[id] = { hidden: true, textContent: "", href: "", disabled: false, events: {},
      addEventListener(type, listener) { this.events[type] = listener; },
      setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; } };
  }
  return { nodes, doc: { getElementById: (id) => nodes[id] } };
}
test("a valid landing offers explicit app and copy actions without making network requests", async () => {
  assert.equal(typeof page.mountInvitationPage, "function");
  const fixture = documentFixture();
  const copied = [];
  page.mountInvitationPage({ doc: fixture.doc, href, now: () => now, clipboard: { writeText: async (value) => copied.push(value) } });
  assert.equal(fixture.nodes["invite-details"].hidden, false);
  assert.equal(fixture.nodes["invite-code"].textContent, "ABCDE12345");
  assert.equal(fixture.nodes["open-app"].href, "bizimanilarimiz://pairing#code=ABCDE12345");
  assert.equal(fixture.nodes["test-build-note"].hidden, true);
  assert.deepEqual(copied, []);
  await fixture.nodes["copy-code"].events.click();
  assert.deepEqual(copied, ["ABCDE12345"]);
});
test("a preview invitation's main action opens only the isolated test app", () => {
  const fixture = documentFixture();
  page.mountInvitationPage({ doc: fixture.doc, href: `${href}&app=preview`, now: () => now });
  assert.equal(fixture.nodes["invite-details"].hidden, false);
  assert.equal(fixture.nodes["open-app"].href, "bizimanilarimiz-test://pairing#code=ABCDE12345");
  assert.equal(fixture.nodes["open-app"].textContent, "Test Sürümünü Aç");
  assert.equal(fixture.nodes["test-build-note"].hidden, false);
  assert.doesNotMatch(fixture.nodes["open-app"].href, /app=/);
});
test("unknown and duplicate preview channels leave the landing actions hidden", () => {
  for (const fragment of ["app=evil", "app=preview&app=preview", "app=bizimanilarimiz-test://evil"]) {
    const fixture = documentFixture();
    page.mountInvitationPage({ doc: fixture.doc, href: `${href}&${fragment}`, now: () => now });
    assert.equal(fixture.nodes["invite-details"].hidden, true);
    assert.equal(fixture.nodes["open-app"].href, "");
  }
});
test("invalid or expired landings leave all app actions hidden", () => {
  assert.equal(typeof page.mountInvitationPage, "function");
  for (const location of ["https://evil.test/invite#code=ABCDE12345", `${href}&expires=${now}`]) {
    const fixture = documentFixture();
    page.mountInvitationPage({ doc: fixture.doc, href: location, now: () => now });
    assert.equal(fixture.nodes["invite-details"].hidden, true);
    assert.equal(fixture.nodes["open-app"].href, "");
    assert.match(fixture.nodes["invite-status"].textContent, /geçersiz|süresi/i);
  }
});
