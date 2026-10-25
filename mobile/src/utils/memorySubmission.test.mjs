import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("./memorySubmission.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const module = { exports: {} };
vm.runInThisContext(`(function(module,exports){${outputText}\n})`)(module, module.exports);
const { createMemorySubmission, createOperationId, getSubmissionIdentity } = module.exports;

const asset = (id, fileName = "same.jpg") => ({
  id, uri: `file:///${id}`, fileName, mimeType: "image/jpeg", type: "photo",
});
const input = (assets = [asset("a"), asset("b")]) => ({
  metadata: { text: "Our memory", happened_at: "2026-10-24T10:00:00.000Z", latitude: 41, longitude: 29 },
  assets,
});
const memory = (id = "memory-1", media = []) => ({ id, media });
const statusError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(overrides = {}) {
  let scope = "user-1:couple-1:0";
  let nextId = 0;
  const calls = { upload: [], create: [], append: [] };
  const deps = {
    getScope: () => scope,
    createOperationId: () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`,
    upload: async (item) => {
      calls.upload.push(item.id);
      return { storage_path: `memories/${item.id}.jpg`, media_type: item.type };
    },
    create: async (payload) => {
      calls.create.push(structuredClone(payload));
      return memory("memory-1", payload.media);
    },
    append: async (id, media, operationId) => {
      calls.append.push({ id, media: structuredClone(media), operationId });
      return memory(id, media);
    },
    ...overrides,
  };
  const controller = createMemorySubmission(deps);
  return { controller, calls, deps, setScope: (next) => { scope = next; } };
}

test("partial upload retry appends only missing assets to the created memory", async () => {
  const s = setup();
  let fail = true;
  const upload = s.deps.upload;
  s.deps.upload = async (item) => {
    if (item.id === "b" && fail) { s.calls.upload.push(item.id); throw statusError(0); }
    return upload(item);
  };
  const first = await s.controller.submit(input());
  assert.equal(first.status, "partial");
  assert.equal(first.memoryId, "memory-1");
  assert.deepEqual(first.remainingAssets.map((item) => item.id), ["b"]);
  fail = false;
  const second = await s.controller.submit(input());
  assert.equal(second.status, "complete");
  assert.deepEqual(s.calls.upload, ["a", "b", "b"]);
  assert.equal(s.calls.create.length, 1);
  assert.equal(s.calls.append.length, 1);
  assert.equal(s.calls.append[0].id, "memory-1");
  assert.deepEqual(s.calls.append[0].media.map((item) => item.storage_path), ["memories/b.jpg"]);
});

test("lost create response replays the same operation and immutable payload before uploads", async () => {
  const s = setup();
  let attempts = 0;
  s.deps.create = async (payload) => {
    s.calls.create.push(structuredClone(payload));
    if (++attempts === 1) throw statusError(0);
    return memory();
  };
  const submission = input();
  await assert.rejects(s.controller.submit(submission), /HTTP 0/);
  submission.metadata.text = "Changed after timeout";
  submission.assets[0].uri = "file:///changed";
  const result = await s.controller.submit(submission);
  assert.equal(result.status, "complete");
  assert.deepEqual(s.calls.create[0], s.calls.create[1]);
  assert.equal(s.calls.create[1].text, "Our memory");
  assert.deepEqual(s.calls.upload, ["a", "b"]);
  assert.equal(s.calls.append.length, 0);
});

test("lost append response replays one media batch without another upload or create", async () => {
  const s = setup();
  const upload = s.deps.upload;
  let failUpload = true;
  s.deps.upload = async (item) => {
    if (item.id === "b" && failUpload) { s.calls.upload.push(item.id); throw statusError(0); }
    return upload(item);
  };
  await s.controller.submit(input());
  failUpload = false;
  let appendAttempts = 0;
  s.deps.append = async (id, media, operationId) => {
    s.calls.append.push({ id, media: structuredClone(media), operationId });
    if (++appendAttempts === 1) throw statusError(503);
    return memory(id);
  };
  await assert.rejects(s.controller.submit(input()), /HTTP 503/);
  const result = await s.controller.submit(input());
  assert.equal(result.status, "complete");
  assert.equal(s.calls.create.length, 1);
  assert.deepEqual(s.calls.upload, ["a", "b", "b"]);
  assert.deepEqual(s.calls.append[0], s.calls.append[1]);
});

for (const response of [{}, { id: "" }, { id: "   " }, { id: 7 }, null]) {
  test(`invalid create acknowledgement ${JSON.stringify(response)} replays the exact operation without uploads`, async () => {
    const s = setup();
    s.deps.create = async (payload) => {
      s.calls.create.push(structuredClone(payload));
      return s.calls.create.length === 1 ? response : memory();
    };
    await assert.rejects(s.controller.submit(input()), /yanıtı doğrulanamadı/);
    assert.equal(s.controller.getState().pending, true);
    assert.equal(s.controller.releaseForEditing(), false);
    const changed = input([asset("new")]);
    changed.metadata.text = "Changed after invalid acknowledgement";
    const result = await s.controller.submit(changed);
    assert.equal(result.status, "complete");
    assert.deepEqual(s.calls.create[0], s.calls.create[1]);
    assert.deepEqual(s.calls.upload, ["a", "b"]);
    assert.equal(s.calls.append.length, 0);
  });
}

test("append acknowledgement for another memory preserves and replays the same batch", async () => {
  const s = setup();
  let failUpload = true;
  const upload = s.deps.upload;
  s.deps.upload = async (item) => {
    if (item.id === "b" && failUpload) { s.calls.upload.push(item.id); throw statusError(0); }
    return upload(item);
  };
  await s.controller.submit(input());
  failUpload = false;
  s.deps.append = async (id, media, operationId) => {
    s.calls.append.push({ id, media: structuredClone(media), operationId });
    return memory(s.calls.append.length === 1 ? "other-memory" : id);
  };
  await assert.rejects(s.controller.submit(input()), /yanıtı doğrulanamadı/);
  assert.equal(s.controller.getState().memoryId, "memory-1");
  assert.equal(s.controller.getState().pending, true);
  assert.equal((await s.controller.submit(input())).status, "complete");
  assert.deepEqual(s.calls.append[0], s.calls.append[1]);
  assert.equal(s.calls.create.length, 1);
  assert.deepEqual(s.calls.upload, ["a", "b", "b"]);
});

test("invalid acknowledgement followed by rejection cannot release the create operation", async () => {
  const s = setup();
  s.deps.create = async (payload) => {
    s.calls.create.push(payload);
    if (s.calls.create.length === 1) return {};
    throw statusError(409);
  };
  await assert.rejects(s.controller.submit(input()), /yanıtı doğrulanamadı/);
  await assert.rejects(s.controller.submit(input()), /HTTP 409/);
  assert.equal(s.controller.getState().canEdit, false);
  assert.equal(s.controller.releaseForEditing(), false);
});

test("two same-tick submits hold the lock through the final POST", async () => {
  const s = setup();
  let finish;
  s.deps.create = async (payload) => {
    s.calls.create.push(payload);
    return new Promise((resolve) => { finish = resolve; });
  };
  const first = s.controller.submit(input());
  assert.equal((await s.controller.submit(input())).status, "busy");
  await tick();
  assert.equal((await s.controller.submit(input())).status, "busy");
  assert.deepEqual(s.calls.upload, ["a", "b"]);
  assert.equal(s.calls.create.length, 1);
  finish(memory());
  await first;
  await s.controller.submit(input());
  assert.equal(s.calls.create.length, 1, "completed screen cannot create again before navigation");
});

test("duplicate filenames are independent assets, not retry identity", async () => {
  const s = setup();
  s.deps.upload = async (item) => {
    s.calls.upload.push(item.id);
    if (item.id === "second") throw statusError(0);
    return { storage_path: `memories/${item.id}.jpg`, media_type: "photo" };
  };
  const result = await s.controller.submit(input([asset("first"), asset("second")]));
  assert.deepEqual(result.remainingAssets.map((item) => item.id), ["second"]);
  assert.equal(s.calls.create[0].media.length, 1);
});

for (const status of [400, 409, 422]) {
  test(`HTTP ${status} blocks implicit retry and operation ID rotation`, async () => {
    const s = setup();
    s.deps.create = async (payload) => { s.calls.create.push(payload); throw statusError(status); };
    await assert.rejects(s.controller.submit(input()), new RegExp(`HTTP ${status}`));
    await assert.rejects(s.controller.submit(input()), new RegExp(`HTTP ${status}`));
    assert.equal(s.calls.create.length, 1);
    assert.equal(s.controller.getState().blocked, true);
  });
}

test("a scope change during upload discards the operation before it can create", async () => {
  const s = setup();
  let finish;
  s.deps.upload = () => new Promise((resolve) => { finish = resolve; });
  const pending = s.controller.submit(input());
  await tick(); // Durable write-ahead checkpoint completes before upload starts.
  s.setScope("user-1:couple-2:1");
  finish({ storage_path: "old/a.jpg", media_type: "photo" });
  assert.equal((await pending).status, "discarded");
  assert.equal(s.calls.create.length, 0);
});

test("scope change after a lost response cannot replay into another relationship", async () => {
  const s = setup();
  s.deps.create = async (payload) => { s.calls.create.push(payload); throw statusError(0); };
  await assert.rejects(s.controller.submit(input()), /HTTP 0/);
  s.setScope("user-1:couple-2:1");
  assert.equal((await s.controller.submit(input())).status, "discarded");
  assert.equal(s.calls.create.length, 1);
});

test("a stale write response returns discarded instead of success", async () => {
  const s = setup();
  let finish;
  s.deps.create = () => new Promise((resolve) => { finish = resolve; });
  const pending = s.controller.submit(input());
  await tick();
  s.setScope("user-2:solo:2");
  finish(memory());
  assert.equal((await pending).status, "discarded");
});

test("rejects more than ten selected media before any uploads", async () => {
  const s = setup();
  await assert.rejects(s.controller.submit(input(Array.from({ length: 11 }, (_, i) => asset(String(i))))), /10/);
  assert.equal(s.calls.upload.length, 0);
  assert.equal(s.calls.create.length, 0);
});

test("all uploads failing before a write releases the form for editing", async () => {
  const s = setup();
  s.deps.upload = async () => { throw statusError(400); };
  const submission = input();
  submission.metadata.text = "";
  assert.equal((await s.controller.submit(submission)).status, "partial");
  assert.equal(s.controller.getState().started, false);
  assert.equal(s.calls.create.length, 0);
});

for (const [firstStatus, laterStatus] of [[0, 409], [500, 400]]) {
  test(`uncertain HTTP ${firstStatus} then HTTP ${laterStatus} must not rotate the create operation`, async () => {
    const s = setup();
    let status = firstStatus;
    s.deps.create = async (payload) => { s.calls.create.push(payload); throw statusError(status); };
    await assert.rejects(s.controller.submit(input()), new RegExp(`HTTP ${firstStatus}`));
    assert.equal(s.controller.releaseForEditing(), false);
    status = laterStatus;
    await assert.rejects(s.controller.submit(input()), new RegExp(`HTTP ${laterStatus}`));
    assert.equal(s.controller.releaseForEditing(), false, "a later rejection does not prove the first write failed");
    assert.equal(s.controller.getState().canEdit, false);
    assert.equal(s.calls.create[0].client_operation_id, s.calls.create[1].client_operation_id);
  });
}

test("an explicitly rejected first create may reset, but an acknowledged create cannot", async () => {
  const s = setup();
  s.deps.create = async (payload) => { s.calls.create.push(payload); throw statusError(409); };
  await assert.rejects(s.controller.submit(input()), /HTTP 409/);
  assert.equal(s.controller.getState().canEdit, true);
  assert.equal(s.controller.releaseForEditing(), true, "explicit action may replace a rejected create");
  s.deps.create = async (payload) => { s.calls.create.push(payload); return memory(); };
  await s.controller.submit(input());
  assert.notEqual(s.calls.create[0].client_operation_id, s.calls.create[1].client_operation_id);
  assert.equal(s.controller.releaseForEditing(), false, "acknowledged create must never become another create");
});

test("operation IDs use cryptographic bytes with UUID4 version and variant bits", () => {
  const seen = new Set(Array.from({ length: 30 }, () => createOperationId()));
  assert.equal(seen.size, 30);
  for (const id of seen) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("same-user token refresh keeps the cached couple identity and pending write", async () => {
  const paired = { id: "couple-1" };
  const active = getSubmissionIdentity("authenticated", "user-1", paired);
  const refreshing = getSubmissionIdentity("refreshing", "user-1", paired);
  assert.equal(active, refreshing);
  assert.equal(getSubmissionIdentity("authenticated", "user-1", undefined), null);
  assert.equal(getSubmissionIdentity("unauthenticated", "user-1", paired), null);
  assert.notEqual(getSubmissionIdentity("authenticated", "user-2", paired), active);
  assert.equal(getSubmissionIdentity("refreshing", "user-1", null), "user-1:solo");
  const s = setup();
  s.setScope(`${active}:0`);
  let finish;
  s.deps.create = (payload) => { s.calls.create.push(payload); return new Promise((resolve) => { finish = resolve; }); };
  const pending = s.controller.submit(input());
  await tick();
  s.setScope(`${refreshing}:0`);
  finish(memory());
  assert.equal((await pending).status, "complete");
});

test("process restart replays a lost response with the persisted ID, payload and uploaded paths", async () => {
  let disk = null;
  const first = setup({ persist: async (state) => { disk = structuredClone(state); } });
  first.deps.create = async (payload) => { first.calls.create.push(structuredClone(payload)); throw statusError(0); };
  await assert.rejects(first.controller.submit(input()), /HTTP 0/);
  assert.ok(disk?.pending, "write-ahead checkpoint must survive the process");
  const restarted = setup({ persist: async () => {} });
  assert.equal(restarted.controller.restore(disk), true);
  const changed = input([asset("different")]); changed.metadata.text = "changed";
  assert.equal((await restarted.controller.submit(changed)).status, "complete");
  assert.deepEqual(restarted.calls.create[0], first.calls.create[0]);
  assert.deepEqual(restarted.calls.upload, [], "already uploaded files are never uploaded again");
});

test("append uses the same single-flight controller and durable operation after restart", async () => {
  let disk;
  const s = setup({ initialMemory: { id: "existing", mediaCount: 29 }, persist: async (state) => { disk = structuredClone(state); } });
  await assert.rejects(s.controller.submit(input()), /30/);
  s.deps.append = async (id, media, operationId) => { s.calls.append.push({ id, media, operationId }); throw statusError(0); };
  await assert.rejects(s.controller.submit(input([asset("a")])), /HTTP 0/);
  assert.equal(s.calls.create.length, 0);
  const restarted = setup({ initialMemory: { id: "existing", mediaCount: 29 } });
  assert.equal(restarted.controller.restore(disk), true);
  assert.equal((await restarted.controller.submit(input())).status, "complete");
  assert.equal(restarted.calls.append[0].operationId, s.calls.append[0].operationId);
  assert.equal(restarted.calls.append[0].id, "existing");
  assert.equal(restarted.calls.create.length, 0);
});

test("failed durable checkpoint prevents the remote write", async () => {
  const s = setup({ persist: async () => { throw new Error("disk full"); } });
  await assert.rejects(s.controller.submit(input()), /disk full/);
  assert.equal(s.calls.create.length, 0);
  assert.equal(s.calls.append.length, 0);
});
test("explicitly rejected append can release for a corrected batch without becoming a create", async () => {
  const s = setup({ initialMemory: { id: "existing", mediaCount: 1 } });
  s.deps.append = async () => { throw statusError(400); };
  await assert.rejects(s.controller.submit(input([asset("a")])), /HTTP 400/);
  assert.equal(s.controller.getState().canEdit, true);
  assert.equal(s.controller.releaseForEditing(), true);
  s.deps.append = async (id) => memory(id);
  assert.equal((await s.controller.submit(input([asset("b")]))).status, "complete");
  assert.equal(s.calls.create.length, 0);
});
