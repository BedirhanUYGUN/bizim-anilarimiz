import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
function load(path, storage = {}) {
  const filename = resolve(here, path);
  if (!existsSync(filename)) return {};
  const module = { exports: {} };
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const requireLocal = (name) => name === "./secureStorage"
    ? { secureStorage: storage } : load(resolve(dirname(filename), `${name}.ts`), storage);
  vm.runInThisContext(`(function(require,module,exports){${outputText}\n})`, { filename })(requireLocal, module, module.exports);
  return module.exports;
}
function exported(module, name) {
  assert.equal(typeof module[name], "function", `${name} behavior must be implemented`);
  return module[name];
}
const clock = 1_800_000_000_000;
const code = "ABCDE12345";
const url = (fragment) => `https://bizimanilarimiz.example.com/invite.html#${fragment}`;

test("new passwords reject the formerly accepted six characters", () => {
  assert.equal(load("../utils/validation.ts").isValidPassword("123456"), false);
});
test("new password policy matches the server UTF-8 boundary rather than UTF-16 length", () => {
  const validate = exported(load("./passwordPolicy.ts"), "newPasswordError");
  assert.ok(validate("1234567"));
  assert.equal(validate("12345678"), null);
  assert.equal(validate("x".repeat(72)), null);
  assert.ok(validate("x".repeat(73)));
  assert.equal(validate("ü".repeat(36)), null);
  assert.ok(validate("ü".repeat(37)));
  assert.ok(validate("😀".repeat(4)), "four Unicode characters are not eight characters");
  assert.equal(validate("😀".repeat(8)), null);
});
test("legacy login accepts a nonempty old password and preserves the server character cap", () => {
  const validate = exported(load("./passwordPolicy.ts"), "loginPasswordError");
  assert.equal(validate("a"), null);
  assert.equal(validate("ü".repeat(72)), null);
  assert.ok(validate(""));
  assert.ok(validate("a".repeat(73)));
});
test("invitation links keep the code in the fragment on the one trusted HTTPS landing", () => {
  const links = load("./invitationLinks.ts");
  const build = exported(links, "buildInvitationLink");
  const parse = exported(links, "parseInvitationLink");
  const shared = build(code, clock + 60_000);
  assert.equal(new URL(shared).origin, "https://bizimanilarimiz.example.com");
  assert.equal(new URL(shared).pathname, "/invite.html");
  assert.equal(new URL(shared).search, "");
  assert.deepEqual(parse(shared, clock), { status: "valid", code, expiresAt: clock + 60_000 });
});
test("production and isolated test schemes can hand the same code to explicit pairing", () => {
  const parse = exported(load("./invitationLinks.ts"), "parseInvitationLink");
  for (const scheme of ["bizimanilarimiz", "bizimanilarimiz-test"]) {
    assert.deepEqual(parse(`${scheme}://pairing#code=${code}`, clock), { status: "valid", code, expiresAt: null });
  }
});
test("a preview build shares a public channel hint but native pairing receives only code and expiry", () => {
  const links = load("./invitationLinks.ts");
  const previous = process.env.EXPO_PUBLIC_APP_VARIANT;
  try {
    process.env.EXPO_PUBLIC_APP_VARIANT = "preview";
    const shared = links.buildInvitationLink(code, clock + 60_000);
    assert.equal(new URLSearchParams(new URL(shared).hash.slice(1)).get("app"), "preview");
    assert.deepEqual(links.parseInvitationLink(shared, clock), { status: "valid", code, expiresAt: clock + 60_000 });
    assert.equal(links.parseInvitationLink(`bizimanilarimiz-test://pairing#code=${code}&app=preview`, clock), null);
    process.env.EXPO_PUBLIC_APP_VARIANT = "production";
    assert.equal(new URLSearchParams(new URL(links.buildInvitationLink(code)).hash.slice(1)).has("app"), false);
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_APP_VARIANT;
    else process.env.EXPO_PUBLIC_APP_VARIANT = previous;
  }
});
test("invitation channel hints cannot introduce arbitrary app schemes or duplicate selectors", () => {
  const parse = load("./invitationLinks.ts").parseInvitationLink;
  for (const channel of ["evil", "https://evil.test", "preview&app=preview"]) {
    assert.equal(parse(url(`code=${code}&app=${channel}`), clock), null);
  }
});
test("untrusted invitation URLs never become pending account actions", () => {
  const parse = exported(load("./invitationLinks.ts"), "parseInvitationLink");
  for (const invalid of [
    `https://evil.test/invite.html#code=${code}`,
    `https://bizimanilarimiz.example.com.evil.test/invite.html#code=${code}`,
    `http://bizimanilarimiz.example.com/invite.html#code=${code}`,
    `https://name@bizimanilarimiz.example.com/invite.html#code=${code}`,
    `https://bizimanilarimiz.example.com:444/invite.html#code=${code}`,
    `https://bizimanilarimiz.example.com/reset-password.html#code=${code}`,
    `https://bizimanilarimiz.example.com/invite.html?code=${code}`,
    url(`code=${code}&code=ZYXWV98765`), url(`code=${code}&token=secret`),
    url("code=ABCDE1234"), url("code=ABCDE123456"), url("code=abcde12345"),
    `bizimanilarimiz://reset-password#code=${code}`, `untrusted://pairing#code=${code}`,
  ]) assert.equal(parse(invalid, clock), null, invalid);
});
test("an expired invitation is distinguishable from an invalid or live invitation", () => {
  const parse = exported(load("./invitationLinks.ts"), "parseInvitationLink");
  assert.deepEqual(parse(url(`code=${code}&expires=${clock}`), clock), { status: "expired" });
  assert.equal(parse(url(`code=${code}&expires=invalid`), clock), null);
});
test("Cloudflare's exact clean invite alias preserves a fragment-only invitation", () => {
  const parse = exported(load("./invitationLinks.ts"), "parseInvitationLink");
  assert.deepEqual(parse(`https://bizimanilarimiz.example.com/invite#code=${code}`, clock), { status: "valid", code, expiresAt: null });
  assert.equal(parse(`https://bizimanilarimiz.example.com/invite/other#code=${code}`, clock), null);
});
test("invitation acceptance checks are bounded to foreground unexpired pending invitations", () => {
  const check = exported(load("./invitationLinks.ts"), "shouldCheckInvitation");
  const pending = { code, expiresAt: clock + 1000, active: true, paired: false };
  assert.equal(check(pending, clock), true);
  assert.equal(check({ ...pending, active: false }, clock), false);
  assert.equal(check({ ...pending, paired: true }, clock), false);
  assert.equal(check({ ...pending, expiresAt: clock }, clock), false);
  assert.equal(check({ ...pending, code: null }, clock), false);
});
test("account recovery links use trusted exact routes and cannot be mistaken for invites", () => {
  const parse = exported(load("./invitationLinks.ts"), "parseAccountLink");
  assert.deepEqual(parse("bizimanilarimiz://reset-password?token=reset_token"), { kind: "reset-password", token: "reset_token" });
  assert.deepEqual(parse("https://bizimanilarimiz.example.com/verify-email.html#token=verify_token"), { kind: "verify-email", token: "verify_token" });
  assert.equal(parse("https://evil.test/reset-password?token=reset_token"), null);
  assert.equal(parse(url(`code=${code}`)), null);
  assert.equal(parse("bizimanilarimiz://reset-password?token=one&token=two"), null);
});

function memoryStorage(initial = null) {
  let value = initial;
  return { getItem: async () => value, setItem: async (_key, next) => { value = next; }, removeItem: async () => { value = null; }, value: () => value };
}
test("an invitation survives a login or cold start until explicit accept or dismissal", async () => {
  const create = exported(load("./pendingInvitation.ts"), "createPendingInvitationStore");
  const storage = memoryStorage();
  const first = create(storage, () => clock);
  await first.remember({ status: "valid", code, expiresAt: clock + 60_000 });
  const second = create(storage, () => clock + 100);
  await second.hydrate();
  assert.equal(second.getSnapshot().invitation.code, code);
  await second.clear();
  assert.equal(second.getSnapshot().invitation, null);
  assert.equal(storage.value(), null);
});
test("expired saved invitations are removed instead of reopening pairing after login", async () => {
  const create = exported(load("./pendingInvitation.ts"), "createPendingInvitationStore");
  const storage = memoryStorage(JSON.stringify({ code, receivedAt: clock - 1000, expiresAt: clock - 1 }));
  const store = create(storage, () => clock);
  await store.hydrate();
  assert.equal(store.getSnapshot().invitation, null);
  assert.equal(store.getSnapshot().notice, "expired");
  assert.equal(storage.value(), null);
});
test("corrupt saved code types cannot become a pairing intent", async () => {
  const create = exported(load("./pendingInvitation.ts"), "createPendingInvitationStore");
  const storage = memoryStorage(JSON.stringify({ code: 1234567890, receivedAt: clock, expiresAt: clock + 1000 }));
  const store = create(storage, () => clock);
  await store.hydrate();
  assert.equal(store.getSnapshot().invitation, null);
});
test("late hydration cannot overwrite a newer foreground invitation", async () => {
  const create = exported(load("./pendingInvitation.ts"), "createPendingInvitationStore");
  let finish;
  const storage = memoryStorage();
  storage.getItem = () => new Promise((resolveRead) => { finish = resolveRead; });
  const store = create(storage, () => clock);
  const hydration = store.hydrate();
  await store.remember({ status: "valid", code, expiresAt: clock + 1000 });
  finish(JSON.stringify({ code: "ZYXWV98765", receivedAt: clock - 1, expiresAt: clock + 500 }));
  await hydration;
  assert.equal(store.getSnapshot().invitation.code, code);
});
test("a pending save cannot resurrect an invitation after explicit clear", async () => {
  const create = exported(load("./pendingInvitation.ts"), "createPendingInvitationStore");
  const storage = memoryStorage();
  const originalSet = storage.setItem;
  let finish;
  storage.setItem = async (...args) => { await new Promise((resolveWrite) => { finish = resolveWrite; }); return originalSet(...args); };
  const store = create(storage, () => clock);
  const saving = store.remember({ status: "valid", code, expiresAt: clock + 1000 });
  await Promise.resolve();
  const clearing = store.clear();
  finish();
  await Promise.all([saving, clearing]);
  assert.equal(store.getSnapshot().invitation, null);
  assert.equal(storage.value(), null);
});
