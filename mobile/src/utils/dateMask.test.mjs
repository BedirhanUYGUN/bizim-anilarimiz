import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("./dateMask.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
});

const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
const { formatDateInput, isoToDisplayDate, displayDateToIso, isValidDisplayDate } = await import(moduleUrl);

assert.equal(formatDateInput("01062027"), "01.06.2027");
assert.equal(formatDateInput("01.06.2027"), "01.06.2027");
assert.equal(formatDateInput("01062027123"), "01.06.2027");
assert.equal(formatDateInput("1a2b3c"), "12.3");
assert.equal(isoToDisplayDate("2027-06-01"), "01.06.2027");
assert.equal(displayDateToIso("01.06.2027"), "2027-06-01");
assert.equal(displayDateToIso("31.02.2027"), null);
assert.equal(displayDateToIso("01062027"), "2027-06-01");
assert.equal(isValidDisplayDate("01.06.2027"), true);
assert.equal(isValidDisplayDate("31.02.2027"), false);

console.log("dateMask tests passed");
