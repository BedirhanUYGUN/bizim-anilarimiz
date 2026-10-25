import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./validation.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
});

const policySource = readFileSync(new URL("../lib/passwordPolicy.ts", import.meta.url), "utf8");
const policyCode = ts.transpileModule(policySource, { compilerOptions: {
  module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022,
} }).outputText;
const policyUrl = `data:text/javascript;base64,${Buffer.from(policyCode).toString("base64")}`;
const linkedCode = outputText.replace('"../lib/passwordPolicy"', JSON.stringify(policyUrl));
const moduleUrl = `data:text/javascript;base64,${Buffer.from(linkedCode).toString("base64")}`;
const validation = await import(moduleUrl);

test("parses only valid coordinate pairs", () => {
  assert.equal(typeof validation.parseCoordinatePair, "function");
  assert.deepEqual(validation.parseCoordinatePair("0", "0"), { latitude: 0, longitude: 0 });
  assert.deepEqual(validation.parseCoordinatePair("41.0082", "28.9784"), {
    latitude: 41.0082,
    longitude: 28.9784,
  });
  assert.equal(validation.parseCoordinatePair("91", "28.9784"), null);
  assert.equal(validation.parseCoordinatePair("41.0082", "181"), null);
  assert.equal(validation.parseCoordinatePair("41abc", "28.9784"), null);
  assert.equal(validation.parseCoordinatePair(["41.0082"], "28.9784"), null);
});

test("treats zero coordinates as present", () => {
  assert.equal(typeof validation.hasCoordinatePair, "function");
  assert.equal(validation.hasCoordinatePair(0, 0), true);
  assert.equal(validation.hasCoordinatePair(41.0082, 28.9784), true);
  assert.equal(validation.hasCoordinatePair(null, 28.9784), false);
  assert.equal(validation.hasCoordinatePair(41.0082, undefined), false);
});

test("validates relationship start date before submitting", () => {
  assert.equal(typeof validation.getRelationshipStartDateError, "function");
  assert.equal(validation.getRelationshipStartDateError(""), null);
  assert.equal(validation.getRelationshipStartDateError("2024-01-15"), null);
  assert.equal(
    validation.getRelationshipStartDateError("2024-99-99"),
    "Geçersiz başlangıç tarihi. YYYY-MM-DD kullanın.",
  );
  assert.equal(
    validation.getRelationshipStartDateError("2999-01-01"),
    "İlişki başlangıç tarihi gelecekte olamaz.",
  );
});
