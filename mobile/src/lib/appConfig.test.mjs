import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const base = JSON.parse(readFileSync(new URL("app.json", root), "utf8")).expo;
const VARIABLES = ["GOOGLE_MAPS_ANDROID_API_KEY", "EXPO_PUBLIC_EAS_PROJECT_ID"];

/** Evaluates a copy in an empty folder, so a developer's own Firebase file cannot change the result. */
function evaluate({ env = {}, googleServices = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "app-config-"));
  const previous = VARIABLES.map((name) => [name, process.env[name]]);
  try {
    copyFileSync(fileURLToPath(new URL("app.config.js", root)), join(folder, "app.config.js"));
    if (googleServices) writeFileSync(join(folder, "google-services.json"), "{}");
    for (const name of VARIABLES) delete process.env[name];
    Object.assign(process.env, env);
    return createRequire(join(folder, "index.js"))("./app.config.js")({ config: structuredClone(base) });
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    rmSync(folder, { recursive: true });
  }
}

test("a clone without any key keeps app.json and only reports the map as unavailable", () => {
  const config = evaluate();
  assert.deepEqual(config, { ...base, extra: { ...base.extra, googleMapsConfigured: false } });
  assert.equal("config" in config.android, false);
  assert.equal("googleServicesFile" in config.android, false);
  assert.equal("eas" in config.extra, false);
});

test("the maps key reaches only the native Android setting, never the client-visible extra", () => {
  const config = evaluate({ env: { GOOGLE_MAPS_ANDROID_API_KEY: " fake-maps-key " } });
  assert.equal(config.android.config.googleMaps.apiKey, "fake-maps-key");
  assert.equal(config.android.package, base.android.package);
  assert.equal(config.extra.googleMapsConfigured, true);
  delete config.android.config;
  assert.doesNotMatch(JSON.stringify(config), /fake-maps-key/);
});

test("a blank maps key counts as missing", () => {
  const config = evaluate({ env: { GOOGLE_MAPS_ANDROID_API_KEY: "  " } });
  assert.equal(config.extra.googleMapsConfigured, false);
  assert.equal("config" in config.android, false);
});

test("google-services.json is referenced only when it exists", () => {
  assert.equal(evaluate({ googleServices: true }).android.googleServicesFile, "./google-services.json");
});

test("the EAS project id comes from the environment", () => {
  assert.equal(evaluate({ env: { EXPO_PUBLIC_EAS_PROJECT_ID: "fake-project" } }).extra.eas.projectId, "fake-project");
});
