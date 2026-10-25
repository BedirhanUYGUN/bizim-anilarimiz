import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const file = new URL("./countdownWidget.ts", import.meta.url);
const module = { exports: {} };
if (existsSync(file)) {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInThisContext(`(function(module,exports){${outputText}\n})`)(module, module.exports);
}
const required = (name) => {
  assert.equal(typeof module.exports[name], "function", `${name} implementation is required`);
  return module.exports[name];
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const now = Date.parse("2026-10-25T10:00:00Z");
const scope = { userId: "user-a", coupleId: "couple-a", epoch: 1, timeZone: "Europe/Istanbul" };
const dashboard = (coupleId = "couple-a", date = "2026-10-28") => ({
  couple_id: coupleId,
  next_countdowns: [{ title: "SECRET personal anniversary", event_date: "2020-10-28", next_occurrence_date: date }],
});

function setup(options = {}) {
  const calls = { begin: 0, clear: 0, update: [], pin: 0, reads: [], writes: [] };
  const saved = new Map();
  let session = null;
  let generation = -1;
  let nativeView = null;
  const native = {
    async beginSessionAsync(value) { session = value; generation = -1; nativeView = null; calls.begin++; return options.rejectBegin ? false : true; },
    async clearAsync(value, next) {
      calls.clear++;
      const result = await options.clearResult?.(calls.clear);
      if (result === false) return false;
      if (value === session && next >= generation) { generation = next; nativeView = null; }
      return true;
    },
    async updateAsync(value, next, payload) {
      calls.update.push({ generation: next, payload });
      await options.beforeUpdate?.();
      if (options.rejectUpdate) return false;
      if (value !== session || next < generation) return false;
      generation = next;
      nativeView = JSON.parse(payload);
      return true;
    },
    async requestPinAsync() { calls.pin++; return true; },
  };
  const preferences = {
    async getItem(key) { calls.reads.push(key); return options.readPreference ? options.readPreference(key) : saved.get(key) ?? null; },
    async setItem(key, value) { calls.writes.push([key, value]); saved.set(key, value); },
  };
  const controller = required("createCountdownWidgetController")({
    native: options.unavailable ? null : native, preferences, now: () => now, sessionId: "test-session",
  });
  return { controller, calls, saved, view: () => nativeView };
}

test("date countdown uses calendar days across the spring DST transition", () => {
  const days = required("countdownDays");
  assert.equal(days("2026-03-09", "America/New_York", Date.parse("2026-03-08T05:30:00Z")), 1);
  assert.equal(days("2026-11-02", "America/New_York", Date.parse("2026-11-01T04:30:00Z")), 1);
});

test("date parsing rejects impossible dates and invalid timezones", () => {
  const days = required("countdownDays");
  assert.equal(days("2026-02-29", "UTC", now), null);
  assert.equal(days("2028-02-29", "UTC", Date.parse("2028-02-28T23:00:00Z")), 1);
  assert.equal(days("2026-10-28", "invalid/timezone", now), null);
  assert.equal(days("2026-13-01", "UTC", now), null);
});

test("snapshot selects next occurrence and carries no names titles scope identifiers or credentials", () => {
  const build = required("buildCountdownSnapshot");
  const snapshot = build(dashboard(), scope, now);
  assert.equal(snapshot.targetDate, "2026-10-28");
  assert.deepEqual(Object.keys(snapshot).sort(), ["version", "targetDate", "timeZone", "issuedAtMs", "validUntilMs"].sort());
  assert.ok(snapshot.validUntilMs > now && snapshot.validUntilMs <= now + 48 * 3600000);
  assert.equal(JSON.stringify(snapshot).includes("SECRET"), false);
  assert.equal(JSON.stringify(snapshot).includes("user-a"), false);
  assert.equal(JSON.stringify(snapshot).includes("couple-a"), false);
});

test("snapshot refuses other couple data, past dates and unknown recurrence", () => {
  const build = required("buildCountdownSnapshot");
  assert.equal(build(dashboard("couple-other"), scope, now), null);
  assert.equal(build(dashboard("couple-a", "2026-10-01"), scope, now), null);
  assert.equal(build({ couple_id: "couple-a", next_countdowns: [{ event_date: "2020-01-01" }] }, scope, now), null);
});

for (const [eventDate, daysUntil] of [["2026-11-01", 7], ["2026-10-25", 0]]) {
  test(`one-time special API card uses its ${daysUntil ? "future" : "today"} event date when next occurrence is null`, () => {
    const card = { title: "SECRET one-time special", event_date: eventDate, days_until: daysUntil,
      category: "special", next_occurrence_date: null };
    const snapshot = required("buildCountdownSnapshot")({ couple_id: scope.coupleId, next_countdowns: [card] }, scope, now);
    assert.equal(snapshot?.targetDate, eventDate);
    assert.deepEqual(Object.keys(snapshot).sort(), ["version", "targetDate", "timeZone", "issuedAtMs", "validUntilMs"].sort());
  });
}

test("one-time fallback rejects past, invalid and missing event dates", () => {
  const build = required("buildCountdownSnapshot");
  for (const eventDate of ["2026-10-24", "2026-02-29", null]) {
    const card = { title: "SECRET special", event_date: eventDate, days_until: 7,
      category: "special", next_occurrence_date: null };
    assert.equal(build({ couple_id: scope.coupleId, next_countdowns: [card] }, scope, now), null);
  }
});

test("one-time special also accepts an omitted optional next-occurrence field", () => {
  const card = { title: "SECRET special", event_date: "2026-11-01", days_until: 7, category: "special" };
  const snapshot = required("buildCountdownSnapshot")({ couple_id: scope.coupleId, next_countdowns: [card] }, scope, now);
  assert.equal(snapshot?.targetDate, "2026-11-01");
});

test("annual and unknown cards without a next occurrence never infer a date from event_date", () => {
  const build = required("buildCountdownSnapshot");
  for (const category of ["anniversary", "birthday", undefined, "unknown"]) {
    const card = { title: "SECRET annual", event_date: "2026-11-01", days_until: 7,
      category, next_occurrence_date: null };
    assert.equal(build({ couple_id: scope.coupleId, next_countdowns: [card] }, scope, now), null);
  }
});

test("an explicit invalid next occurrence is not masked by a valid special event date", () => {
  const build = required("buildCountdownSnapshot");
  for (const nextDate of ["", "not-a-date", "2026-02-29"]) {
    const card = { title: "SECRET special", event_date: "2026-11-01", days_until: 7,
      category: "special", next_occurrence_date: nextDate };
    assert.equal(build({ couple_id: scope.coupleId, next_countdowns: [card] }, scope, now), null);
  }
});

test("a valid next occurrence retains priority over a one-time event date", () => {
  const card = { title: "SECRET special", event_date: "2026-11-01", days_until: 7,
    category: "special", next_occurrence_date: "2026-11-03" };
  const snapshot = required("buildCountdownSnapshot")({ couple_id: scope.coupleId, next_countdowns: [card] }, scope, now);
  assert.equal(snapshot?.targetDate, "2026-11-03");
});

test("enabled widget publishes a real one-time special cached API card without another request", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  let fetches = 0;
  const card = { title: "SECRET one-time special", event_date: "2026-11-01", days_until: 7,
    category: "special", next_occurrence_date: null };
  await s.controller.refreshDashboard({ couple_id: scope.coupleId, next_countdowns: [card] }, async () => { fetches++; return dashboard(); }, 1);
  assert.equal(fetches, 0);
  assert.equal(s.controller.getState().hasSnapshot, true);
  assert.equal(s.view()?.targetDate, "2026-11-01");
  assert.equal(s.calls.update.length, 1);
  assert.equal(s.calls.update[0].payload.includes("SECRET"), false);
  assert.equal(s.calls.update[0].payload.includes("days_until"), false);
});

test("widget is disabled by default and performs zero dashboard queries while disabled", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  let fetches = 0;
  await s.controller.refreshDashboard(null, async () => { fetches++; return dashboard(); }, 1);
  assert.equal(s.controller.getState().enabled, false);
  assert.equal(fetches, 0);
  assert.equal(s.calls.update.length, 0);
});

test("a rejected cold clear cannot hydrate opt-in or publish a snapshot", async () => {
  const s = setup({ clearResult: async () => false, readPreference: async () => "true" });
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard());
  assert.equal(s.controller.getState().enabled, false);
  assert.equal(s.controller.getState().ready, false);
  assert.ok(s.controller.getState().error);
  assert.equal(s.calls.reads.length, 0);
  assert.equal(s.calls.writes.length, 0);
  assert.equal(s.calls.update.length, 0);
});

for (const mode of ["false", "throw"]) test(`enabling stays disabled when its clear barrier returns ${mode}`, async () => {
  const s = setup({ clearResult: async (call) => {
    if (call === 1) return true;
    if (mode === "throw") throw new Error("disk unavailable");
    return false;
  } });
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard());
  assert.equal(s.controller.getState().enabled, false);
  assert.equal(s.controller.getState().loading, false);
  assert.ok(s.controller.getState().error);
  assert.equal(s.calls.writes.length, 0);
  assert.equal(s.calls.update.length, 0);
});

test("a failed clear when no valid date remains disables publication and reports an error", async () => {
  const s = setup({ clearResult: async (call) => call < 3 });
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard());
  assert.equal(s.controller.getState().hasSnapshot, true);
  await s.controller.refreshDashboard({ couple_id: scope.coupleId, next_countdowns: [] });
  assert.equal(s.controller.getState().enabled, false);
  assert.equal(s.controller.getState().hasSnapshot, false);
  assert.ok(s.controller.getState().error);
});

test("unsupported native builds perform no preferences or dashboard work", async () => {
  const s = setup({ unavailable: true });
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard(), () => { throw new Error("must not fetch"); }, 1);
  assert.equal(s.controller.getState().available, false);
  assert.equal(s.calls.reads.length, 0);
  assert.equal(s.calls.update.length, 0);
});

test("cold hydration clears candidate native state before verified preferences are read", async () => {
  const preference = deferred();
  const s = setup({ readPreference: () => preference.promise });
  await s.controller.initialize();
  await s.controller.setScope(null);
  assert.equal(s.calls.begin, 1);
  assert.equal(s.calls.reads.length, 0);
  const hydration = s.controller.setScope(scope);
  await tick();
  assert.equal(s.controller.getState().enabled, false);
  assert.equal(s.view(), null);
  preference.resolve("true");
  await hydration;
  assert.equal(s.controller.getState().enabled, true);
});

test("late opt-in hydration cannot enable a logged out or replaced identity", async () => {
  const preference = deferred();
  const s = setup({ readPreference: () => preference.promise });
  const hydration = s.controller.setScope(scope);
  await tick();
  s.controller.resetForPrivateBoundary();
  preference.resolve("true");
  await hydration;
  assert.equal(s.controller.getState().enabled, false);
  assert.equal(s.controller.getState().scopeKey, null);
});

test("enabled widget reuses matching cached dashboard with zero extra fetches", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  let fetches = 0;
  await s.controller.refreshDashboard(dashboard(), async () => { fetches++; return dashboard(); }, 1);
  assert.equal(fetches, 0);
  assert.equal(s.view().targetDate, "2026-10-28");
});

test("enabled cache miss allows at most one fetch per foreground cycle", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  let fetches = 0;
  const fetch = async () => { fetches++; throw new Error("offline"); };
  await s.controller.refreshDashboard(null, fetch, 1);
  await s.controller.refreshDashboard(null, fetch, 1);
  assert.equal(fetches, 1);
  await s.controller.refreshDashboard(null, fetch, 2);
  assert.equal(fetches, 2);
});

test("late dashboard response cannot publish after logout", async () => {
  const response = deferred();
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  const pending = s.controller.refreshDashboard(null, () => response.promise, 1);
  await tick();
  s.controller.resetForPrivateBoundary();
  response.resolve(dashboard());
  await pending;
  await tick();
  assert.equal(s.view(), null);
  assert.equal(s.calls.update.length, 0);
});

test("native generation clear prevents late bridge completion from resurrecting a snapshot", async () => {
  const nativeWork = deferred();
  const s = setup({ beforeUpdate: () => nativeWork.promise });
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  const pending = s.controller.refreshDashboard(dashboard(), undefined, 1);
  await tick();
  assert.equal(s.calls.update.length, 1);
  s.controller.resetForPrivateBoundary();
  await tick();
  nativeWork.resolve();
  await pending;
  assert.equal(s.view(), null);
});

test("opt-in preference is scoped to both user and couple", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.setScope({ ...scope, userId: "user-b", epoch: 2 });
  assert.equal(s.controller.getState().enabled, false);
  assert.notEqual(s.calls.reads[0], s.calls.reads[1]);
  await s.controller.setScope({ ...scope, coupleId: "couple-b", epoch: 3 });
  assert.equal(s.controller.getState().enabled, false);
  assert.notEqual(s.calls.reads[0], s.calls.reads[2]);
});

test("disabling immediately clears native data without clearing other opt-in scopes", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard(), undefined, 1);
  assert.ok(s.view());
  await s.controller.setEnabled(false);
  assert.equal(s.view(), null);
  assert.equal(s.calls.writes.at(-1)[1], "false");
});

test("no upcoming valid date clears the snapshot without inventing a countdown", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard(), undefined, 1);
  await s.controller.refreshDashboard({ couple_id: "couple-a", next_countdowns: [] }, undefined, 1);
  assert.equal(s.view(), null);
  assert.equal(s.controller.getState().enabled, true);
});

test("pin request is explicit and never happens during enabling or synchronization", async () => {
  const s = setup();
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard(), undefined, 1);
  assert.equal(s.calls.pin, 0);
  assert.equal(await s.controller.requestPin(), true);
  assert.equal(s.calls.pin, 1);
});

test("rejected native session initialization remains disabled and recoverable", async () => {
  const s = setup({ rejectBegin: true, readPreference: async () => "true" });
  await s.controller.setScope(scope);
  assert.equal(s.controller.getState().ready, false);
  assert.equal(s.controller.getState().enabled, false);
  assert.ok(s.controller.getState().error);
});

test("rejected native payload is reported without claiming an updated snapshot", async () => {
  const s = setup({ rejectUpdate: true });
  await s.controller.setScope(scope);
  await s.controller.setEnabled(true);
  await s.controller.refreshDashboard(dashboard(), undefined, 1);
  assert.equal(s.controller.getState().hasSnapshot, false);
  assert.ok(s.controller.getState().error);
});
