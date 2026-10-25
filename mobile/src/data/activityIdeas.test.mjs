import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load() {
  const path = new URL("./activityIdeas.ts", import.meta.url);
  if (!existsSync(path)) return {};
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInThisContext(`(function(module,exports){${code}\n})`)(module, module.exports);
  return module.exports;
}

test("the offline idea catalogue is bounded, original editable content with unique IDs", () => {
  const { ACTIVITY_IDEAS: ideas } = load();
  assert.ok(Array.isArray(ideas), "a bundled local catalogue is required");
  assert.ok(ideas.length >= 20 && ideas.length <= 30);
  assert.equal(new Set(ideas.map((idea) => idea.id)).size, ideas.length);
  assert.equal(new Set(ideas.map((idea) => idea.title)).size, ideas.length);
  assert.ok(ideas.every((idea) => idea.title.length <= 160 && idea.description.length <= 2000 && idea.tags.length > 0));
});
test("multiple idea filters use AND semantics and clearing them returns the original order", () => {
  const { ACTIVITY_IDEAS: ideas, filterActivityIdeas: filter } = load();
  assert.equal(typeof filter, "function");
  assert.deepEqual(filter([]), ideas);
  const matches = filter(["home", "low-budget"]);
  assert.ok(matches.length > 0 && matches.length < ideas.length);
  assert.ok(matches.every((idea) => idea.tags.includes("home") && idea.tags.includes("low-budget")));
  assert.deepEqual(filter(["low-budget", "home"]), matches);
  assert.equal(filter(["quick", "home", "low-budget", "distance"]).length, 0);
});
test("choosing an idea prefills only editable bucket fields without inventing a date, location or account scope", () => {
  const { ACTIVITY_IDEAS: ideas, ideaToBucketDraft: draft } = load();
  assert.equal(typeof draft, "function");
  const data = draft(ideas[0]);
  assert.deepEqual(data, {
    title: ideas[0].title, type: "activity", description: ideas[0].description,
    target_date: null, latitude: null, longitude: null,
  });
  assert.equal("couple_id" in data || "owner_profile_id" in data || "status" in data, false);
  assert.doesNotMatch(readFileSync(new URL("./activityIdeas.ts", import.meta.url), "utf8"), /\b(?:fetch|useQuery|api\.)/);
});
