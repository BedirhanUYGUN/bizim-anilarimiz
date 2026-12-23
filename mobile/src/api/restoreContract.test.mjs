import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup(respond) {
  const calls = [], bodies = [];
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL("./client.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports,fetch,process,__DEV__){${code}\n})`)(
    () => ({ getPrivateCacheEpoch: () => 0, captureException() {}, createRequestId: () => "request-test" }),
    module, module.exports,
    async (url, init) => { calls.push(`${init.method ?? "GET"} ${new URL(url).pathname}`); bodies.push(init.body); return respond(); },
    { env: { EXPO_PUBLIC_API_URL: "https://unit.test" } }, false,
  );
  module.exports.apiAuth.markReady();
  return { api: module.exports.api, calls, bodies };
}
const legacy = { restorable: true, archived_couple_id: "old", partner: null, archived_at: null, reason: null };

test("restore endpoints use the agreed methods and paths", async () => {
  const { api, calls } = setup(() => Response.json(legacy));
  await api.getRestorableCouple(); await api.createRestoreRequest(); await api.acceptRestoreRequest("old");
  await api.declineRestoreRequest("old"); await api.cancelRestoreRequest(); await api.restoreCouple(); await api.resendVerification();
  assert.deepEqual(calls, [
    "GET /couple/restorable", "POST /couple/restore-requests", "POST /couple/restore-requests/accept",
    "POST /couple/restore-requests/decline", "DELETE /couple/restore-requests", "POST /couple/restore", "POST /auth/resend-verification",
  ]);
});

test("accept and decline name the request they answer", async () => {
  const { api, bodies } = setup(() => Response.json(legacy));
  await api.acceptRestoreRequest("shown-1"); await api.declineRestoreRequest("shown-2");
  assert.deepEqual(bodies.map((body) => JSON.parse(body)), [{ archived_couple_id: "shown-1" }, { archived_couple_id: "shown-2" }]);
});

test("a server without the new fields is treated as requiring consent", async () => {
  const { api } = setup(() => Response.json(legacy));
  assert.deepEqual(await api.getRestorableCouple(), { ...legacy, requires_consent: true, request: null });
});

test("explicit consent fields are kept", async () => {
  const current = { ...legacy, requires_consent: false, request: { direction: "incoming", status: "pending" } };
  const { api } = setup(() => Response.json(current));
  for (const read of ["getRestorableCouple", "createRestoreRequest", "declineRestoreRequest", "cancelRestoreRequest"]) {
    assert.deepEqual(await api[read](), current);
  }
});

for (const [status, detail] of [[413, "Depolama alanın doldu."], [429, "Çok fazla istek gönderildi. Lütfen biraz bekleyin."], [507, "Şu an yükleme yapılamıyor."]]) {
  test(`a presign rejected with ${status} carries the server's text`, async () => {
    const { api } = setup(() => Response.json({ detail }, { status }));
    await assert.rejects(api.createUploadPresign({}), { status, detail });
  });
}
