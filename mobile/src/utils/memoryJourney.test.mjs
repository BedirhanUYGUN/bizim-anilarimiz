import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup({ saved = null, permission = async () => ({ granted: false, canAskAgain: true }), detail = false, append = async () => ({ id: "existing" }), pickerResult = { canceled: true }, confirm = true, memory: memoryPatch = {}, upload } = {}) {
  const states = [], refs = [], effectSlots = [], queue = [];
  let si = 0, ri = 0, ei = 0, epoch = 0, dirty = false, guard;
  const calls = { save: [], create: [], append: [], upload: [], picker: 0, permissions: 0, back: 0, clear: 0, confirmations: 0, deleted: [], toasts: [] };
  const memory = { id: "existing", author_id: "user", happened_at: "2026-10-20T12:00:00.000Z", text: "Anı", media: [], comments: [], ...memoryPatch };
  const toast = { show: (value) => calls.toasts.push(value) };
  const draft = { scope: "user:solo", ready: true, error: null, draft: saved,
    save: async (value) => calls.save.push(structuredClone(value)), clear: async () => { calls.clear++; }, retain: async (assets) => assets };
  function effect(fn, deps, layout = false) {
    const i = ei++; const previous = effectSlots[i];
    if (!previous || !deps || deps.some((value, index) => !Object.is(value, previous.deps?.[index]))) {
      effectSlots[i] = { deps, cleanup: previous?.cleanup };
      queue.push({ i, fn, layout });
    }
  }
  const controllerModule = { exports: {} };
  const controllerCode = ts.transpileModule(readFileSync(new URL("./memorySubmission.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInThisContext(`(function(module,exports){${controllerCode}})`)(controllerModule, controllerModule.exports);
  const require = (name) => {
    if (name === "react") return {
      useState: (initial) => { const i = si++; if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial; return [states[i], (value) => { const next = typeof value === "function" ? value(states[i]) : value; if (!Object.is(next, states[i])) { states[i] = next; dirty = true; } }]; },
      useRef: (initial) => refs[ri++] ??= { current: initial }, useEffect: (fn,deps) => effect(fn,deps), useLayoutEffect: (fn,deps) => effect(fn,deps,true), useCallback: (fn) => fn,
    };
    if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
    if (name === "@react-navigation/native") return { usePreventRemove: (blocked, callback) => { guard = blocked ? callback : null; } };
    if (name === "expo-router") return { useLocalSearchParams: () => detail ? ({ id: "existing" }) : ({}), useNavigation: () => ({ dispatch: () => { calls.back++; } }), router: { canGoBack: () => true, back: () => calls.back++, replace: () => calls.back++ } };
    if (name === "expo-image-picker") return { requestMediaLibraryPermissionsAsync: () => { calls.permissions++; return permission(); }, launchImageLibraryAsync: async () => { calls.picker++; return pickerResult; } };
    if (name.endsWith("/memorySubmission")) return controllerModule.exports;
    if (name.endsWith("/relationshipCache")) return { getPrivateCacheEpoch: () => epoch };
    if (name.endsWith("/AuthContext")) return { useAuth: () => ({ status: "authenticated", session: { user: { id: "user" } } }) };
    if (name.endsWith("/useCouple")) return { useCoupleQuery: () => ({ data: null }) };
    if (name.endsWith("/useMemoryDraft")) return { useMemoryDraft: () => draft };
    if (name.endsWith("/useMemories")) return new Proxy({ useCreateMemory: () => ({ mutateAsync: async (payload) => { calls.create.push(payload); return { id: "created" }; } }), useAddMemoryMedia: () => ({ mutateAsync: async (payload) => { calls.append.push(structuredClone(payload)); return append(payload); } }), useMemoryDetailQuery: () => ({ data: memory, isLoading: false }), useDeleteMemory: () => ({ mutate: (id) => calls.deleted.push(id) }) }, { get: (object,key) => object[key] ?? (() => ({ mutate() {} })) });
    if (name.endsWith("/ThemeContext")) return { useTheme: () => ({ colors: {} }), useThemedStyles: () => ({}) };
    if (name.endsWith("/DialogProvider")) return { useDialog: () => ({ confirm: async () => { calls.confirmations++; return confirm; } }) };
    if (name.endsWith("/useToast")) return { useToast: () => toast };
    if (name.endsWith("/validation")) return { parseCoordinatePair: () => null };
    if (name.endsWith("/extractDetail")) return { extractDetail: (error) => error?.detail ?? null };
    if (name.endsWith("/api/client")) return { ApiError: class extends Error {} };
    if (name.endsWith("/uploadMemoryAsset")) return { uploadMemoryAsset: async (asset) => { calls.upload.push(asset.id); if (upload) return upload(asset); return { storage_path: `memories/${asset.id}`, media_type: asset.type }; } };
    if (name === "react-native-reanimated") return { default: { View: "Animated.View" }, FadeInDown: { delay: () => ({ springify: () => ({ damping() {} }) }) } };
    if (name === "react-native") return { StyleSheet: { create: (value) => value }, Platform: { OS: "android" }, Text: "Text", View: "View", ScrollView: "ScrollView", Alert: { alert() {} } };
    return new Proxy({}, { get: (_object,key) => String(key) });
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(detail ? "../../app/(protected)/memory-detail.tsx" : "../../app/(protected)/create-memory.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}})`)(require,module,module.exports);
  let tree;
  function render() { si = ri = ei = 0; dirty = false; tree = module.exports.default(); return tree; }
  async function settle() {
    for (let count = 0; count < 12; count++) {
      for (const next of queue.splice(0).sort((a,b) => Number(b.layout)-Number(a.layout))) {
        effectSlots[next.i].cleanup?.(); effectSlots[next.i].cleanup = next.fn();
      }
      await Promise.resolve();
      if (dirty) render(); else if (!queue.length) break;
    }
    return tree;
  }
  function find(node, label) {
    if (!node || typeof node !== "object") return null;
    if (node.props?.label === label || node.props?.placeholder === label || node.props?.accessibilityLabel === label) return node.props;
    for (const child of [node.props?.children].flat(Infinity)) { const found = find(child,label); if (found) return found; }
    return null;
  }
  // MediaItem is a real component of this module; expand it to see its own buttons.
  function collect(node, found) {
    if (Array.isArray(node)) node.forEach((child) => collect(child, found));
    else if (typeof node === "string") found.push(node);
    else if (node && typeof node === "object") {
      if (node.props?.accessibilityLabel) found.push(node.props.accessibilityLabel);
      if (node.props?.placeholder) found.push(node.props.placeholder);
      if (node.props?.label) found.push(node.props.label);
      if (typeof node.type === "function") collect(node.type(node.props), found);
      else collect(node.props?.children, found);
    }
    return found;
  }
  return { calls, render, settle, labels: () => collect(tree, []), find: (label) => find(tree,label), scopeChange: () => epoch++, back: () => guard?.({ data: { action: {} } }) };
}

test("restored text/date is not overwritten by the empty first render and success navigates without a timer", async () => {
  const saved = { metadata: { text: "Yarım kalan özel not", happened_at: "2026-10-20T12:00:00Z" }, assets: [], submission: null };
  const s = setup({ saved }); s.render(); await s.settle();
  assert.equal(s.find("Bugünden bir not bırak...").value, saved.metadata.text);
  assert.ok(s.calls.save.length > 0);
  assert.equal(s.calls.save[0].metadata.text, saved.metadata.text);
  await s.find("Anıyı Kaydet").onPress(); s.render(); await s.settle();
  assert.equal(s.calls.create.length, 1); assert.equal(s.calls.create[0].text, saved.metadata.text);
  assert.equal(s.calls.clear, 1); assert.equal(s.calls.back, 1);
});

test("rapid chooser taps and save while the system picker is open cannot start another flow", async () => {
  let finish; const s = setup({ pickerResult: new Promise((resolve) => { finish = resolve; }) });
  s.render(); await s.settle();
  const picker = s.find("Fotoğraf / Video Ekle"); const first = picker.onPress(); const second = picker.onPress();
  await s.find("Anıyı Kaydet").onPress();
  assert.equal(s.calls.picker, 1); assert.equal(s.calls.permissions, 0); assert.equal(s.calls.create.length, 0);
  finish({ canceled: true }); await Promise.all([first,second]);
});

test("a scope change while awaiting the system picker never retains or uploads stale files", async () => {
  let finish; const s = setup({ pickerResult: new Promise((resolve) => { finish = resolve; }) });
  s.render(); await s.settle(); const pending = s.find("Fotoğraf / Video Ekle").onPress();
  s.scopeChange(); finish({ assets: [{ uri: "file:///photo", mimeType: "image/jpeg", type: "image", fileName: "photo.jpg" }] }); await pending;
  assert.equal(s.calls.picker, 1); assert.equal(s.calls.upload.length, 0); assert.equal(s.calls.create.length, 0);
});

test("system-selected photo can be saved without broad gallery permission or an OS permission prompt", async () => {
  const s = setup({ pickerResult: { assets: [{ uri: "file:///photo", mimeType: "image/jpeg", type: "image", fileName: "photo.jpg" }] } });
  s.render(); await s.settle(); await s.find("Fotoğraf / Video Ekle").onPress(); s.render(); await s.settle();
  assert.equal(s.calls.permissions, 0);
  await s.find("Anıyı Kaydet").onPress();
  assert.equal(s.calls.upload.length, 1); assert.equal(s.calls.create.length, 1);
});

test("detail media stays single-flight until the final append acknowledgement", async () => {
  let finish;
  const s = setup({ detail: true, permission: async () => ({ granted: true }),
    pickerResult: { assets: [{ uri: "file:///photo", mimeType: "image/jpeg", fileName: "photo.jpg", fileSize: 30 }] },
    append: () => new Promise((resolve) => { finish = resolve; }) });
  s.render(); await s.settle();
  const button = s.find("Fotoğraf / Video Ekle"); const first = button.onPress();
  await new Promise(setImmediate); s.render();
  assert.equal(s.calls.append.length, 1); assert.equal(s.calls.create.length, 0);
  assert.equal(s.calls.permissions, 0);
  assert.equal(s.find("Eksik Dosyaları Tekrar Dene").disabled, true);
  await button.onPress(); assert.equal(s.calls.picker, 1); assert.equal(s.calls.append.length, 1);
  finish({ id: "existing" }); await first; s.render(); await s.settle();
  assert.equal(s.calls.clear, 1); assert.equal(!!s.find("Fotoğraf / Video Ekle").disabled, false);
});

for (const confirm of [false, true]) test(`unsaved back ${confirm ? "saves before leaving" : "cancellation keeps editing"} without submitting`, async () => {
  const s = setup({ confirm }); s.render(); await s.settle();
  s.find("Bugünden bir not bırak...").onChangeText("Kaybolmayan not"); s.render(); await s.settle();
  s.back(); await new Promise(setImmediate);
  assert.equal(s.calls.confirmations, 1); assert.equal(s.calls.back, confirm ? 1 : 0);
  assert.equal(s.calls.create.length, 0);
  assert.equal(s.calls.save.at(-1).metadata.text, "Kaybolmayan not");
});

test("restored uncertain create is checked with its original operation and without another upload", async () => {
  const asset = { id: "photo-a", uri: "private/photo-a.image", mimeType: "image/jpeg", type: "photo", fileName: "a.jpg" };
  const metadata = { text: "Kayıp yanıt", happened_at: "2026-10-20T12:00:00.000Z" };
  const media = { storage_path: "memories/already-uploaded.jpg", media_type: "photo" };
  const payload = { ...metadata, media: [media], client_operation_id: "00000000-0000-4000-8000-000000000001" };
  const submission = { version: 1, metadata, assets: [asset], uploaded: [[asset.id, media]], attached: [], memoryId: null,
    pending: { kind: "create", operationId: payload.client_operation_id, payload, assetIds: [asset.id] }, ambiguousWriteSeen: true, complete: false };
  const s = setup({ saved: { metadata, assets: [asset], submission } }); s.render(); await s.settle();
  assert.equal(s.find("Bugünden bir not bırak...").editable, false);
  await s.find("Kaydı Tekrar Kontrol Et").onPress();
  assert.deepEqual(s.calls.create, [payload]); assert.equal(s.calls.upload.length, 0);
});

const filled = {
  media: [{ id: "m1", media_type: "photo", url: "https://unit.test/m1" }, { id: "m2", media_type: "video", url: "https://unit.test/m2" }],
  comments: [{ id: "c1", author_id: "user", body: "Kendi yorumum", created_at: "2026-10-20T12:00:00.000Z" }],
};
const EDITING = ["Anıyı düzenle", "Medyayı sil", "Fotoğraf / Video Ekle", "Yorumu sil", "Yorum yaz..."];
const ARCHIVED_TAG = "ARCHIVED_MEMORY_LABEL";

test("an archived memory is labelled, read-only, and can still be deleted by its author", async () => {
  const s = setup({ detail: true, memory: { ...filled, archived: true } }); s.render(); await s.settle();
  const labels = s.labels();
  assert.ok(labels.includes(ARCHIVED_TAG)); assert.ok(labels.includes("Kendi yorumum")); assert.ok(labels.includes("Videoyu Oynat"));
  for (const label of EDITING) assert.ok(!labels.includes(label), `${label} must be hidden`);
  await s.find("Anı seçenekleri").onPress();
  assert.deepEqual(s.calls.deleted, ["existing"]);
});

for (const archived of [false, undefined]) test(`a current memory keeps every action when archived is ${archived}`, async () => {
  const s = setup({ detail: true, memory: { ...filled, archived } }); s.render(); await s.settle();
  const labels = s.labels();
  assert.ok(!labels.includes(ARCHIVED_TAG));
  for (const label of [...EDITING, "Anı seçenekleri"]) assert.ok(labels.includes(label), `${label} must stay visible`);
});

const photo = { assets: [{ uri: "file:///photo", mimeType: "image/jpeg", type: "image", fileName: "photo.jpg" }] };
for (const [status, detail] of [
  [413, "Depolama alanın doldu. Yer açmak için eski anılarından bazılarını silebilirsin."],
  [429, "Çok fazla istek gönderildi. Lütfen biraz bekleyin."],
  [507, "Şu an yükleme yapılamıyor. Lütfen daha sonra tekrar dene."],
]) {
  const reject = async () => { throw Object.assign(new Error(detail), { status, detail }); };
  test(`a new memory rejected with ${status} shows the reason and keeps its text and photo in the draft`, async () => {
    const s = setup({ pickerResult: photo, upload: reject }); s.render(); await s.settle();
    s.find("Bugünden bir not bırak...").onChangeText("Kaybolmayan not"); s.render(); await s.settle();
    await s.find("Fotoğraf / Video Ekle").onPress(); s.render(); await s.settle();
    await s.find("Anıyı Kaydet").onPress(); s.render(); await s.settle();
    assert.match(s.calls.toasts.at(-1).description, new RegExp(detail.slice(0, 20)));
    assert.equal(s.calls.clear, 0); assert.equal(s.calls.back, 0);
    const draft = s.calls.save.at(-1);
    assert.equal(draft.metadata.text, "Kaybolmayan not"); assert.equal(draft.assets.length, 1);
    assert.equal(s.find("Bugünden bir not bırak...").value, "Kaybolmayan not");
  });
  test(`media added to a memory and rejected with ${status} shows the reason and can be retried`, async () => {
    const s = setup({ detail: true, pickerResult: photo, upload: reject }); s.render(); await s.settle();
    await s.find("Fotoğraf / Video Ekle").onPress(); s.render(); await s.settle();
    assert.ok(s.labels().some((text) => text.includes(detail)));
    assert.equal(s.calls.clear, 0); assert.equal(s.calls.append.length, 0);
    assert.equal(s.calls.save.at(-1).assets.length, 1);
    assert.equal(!!s.find("Eksik Dosyaları Tekrar Dene").disabled, false);
  });
}
