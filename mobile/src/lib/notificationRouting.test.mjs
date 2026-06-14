import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./notificationRouting.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
});

const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
const { getNotificationRoute } = await import(moduleUrl);

test("routes think_of_you to dashboard", () => {
  assert.equal(getNotificationRoute({ type: "think_of_you" }), "/(protected)/(tabs)/dashboard");
});

test("routes memory notifications to memory detail", () => {
  assert.equal(
    getNotificationRoute({ type: "memory_activity", memory_id: "mem-1" }),
    "/(protected)/memory-detail?id=mem-1",
  );
  assert.equal(
    getNotificationRoute({ type: "nostalgia", memory_id: "mem-2" }),
    "/(protected)/memory-detail?id=mem-2",
  );
});

test("routes bucket notifications to bucket tab", () => {
  assert.equal(getNotificationRoute({ type: "bucket_activity" }), "/(protected)/(tabs)/bucket");
});

test("routes capsule notifications to capsules screen", () => {
  assert.equal(getNotificationRoute({ type: "capsule" }), "/(protected)/capsules");
  assert.equal(getNotificationRoute({ type: "capsule_available" }), "/(protected)/capsules");
});

test("falls back to dashboard when memory id is missing", () => {
  assert.equal(getNotificationRoute({ type: "memory_activity" }), "/(protected)/(tabs)/dashboard");
  assert.equal(getNotificationRoute({ type: "nostalgia" }), "/(protected)/(tabs)/dashboard");
});

test("returns null for unsupported payload", () => {
  assert.equal(getNotificationRoute({ type: "unknown" }), null);
  assert.equal(getNotificationRoute(null), null);
});
