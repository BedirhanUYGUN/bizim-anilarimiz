import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./countdown.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { formatCountdown } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

test("gelecekteki gün eksi sayı yerine kalan gün olarak yazılır", () => {
  assert.deepEqual(formatCountdown(40), { value: 40, suffix: " gün kaldı" });
});

test("geçmiş gün geçen gün olarak yazılır", () => {
  assert.deepEqual(formatCountdown(-812), { value: 812, suffix: " gündür" });
});

test("özel günler ekranı ortak etiketi kullanır", () => {
  const screen = readFileSync(new URL("../../app/(protected)/special-dates.tsx", import.meta.url), "utf8");
  assert.match(screen, /formatCountdown\(-daysSince\(d\.event_date\)\)/);
  assert.doesNotMatch(screen, /suffix=" gündür"/);
});
