import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const request = (direction, status = "pending", retry_after = null) =>
  ({ direction, status, created_at: future(-1), expires_at: future(13), retry_after });
const base = {
  restorable: true, archived_couple_id: "old", partner: { full_name: "Deniz" },
  archived_at: future(-40), reason: null, requires_consent: true, request: null,
};

function load(path, requireLocal) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
  return module.exports;
}

function setup(options = {}) {
  // `data: undefined` and `couple: undefined` mean "not loaded yet", not "use the default".
  const { data, couple } = { data: base, couple: null, ...options };
  const { isError = false, confirm = async () => true, results = {}, pending = [] } = options;
  const states = [], refs = [];
  let si = 0, ri = 0, epoch = 0;
  const calls = { create: 0, accept: 0, decline: 0, cancel: 0, restore: 0, sent: [], confirmations: [], toasts: [], refetch: 0, routes: [], enabled: [] };
  const query = { data, isError, refetch: () => { calls.refetch++; } };
  const mutation = (name) => () => ({
    isPending: pending.includes(name),
    mutateAsync: async (...args) => { calls[name]++; calls.sent.push([name, ...args]); return results[name]?.(); },
  });
  const requireLocal = (name) => {
    if (name === "react") return {
      useState: (initial) => { const i = si++; if (!(i in states)) states[i] = initial; return [states[i], (next) => { states[i] = next; }]; },
      useRef: (initial) => refs[ri++] ??= { current: initial },
    };
    if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: "Fragment" };
    if (name.endsWith("/useCouple")) return {
      useCoupleQuery: () => ({ data: couple }),
      useRestorableCouple: (enabled = true) => { calls.enabled.push(enabled); return query; },
      useCreateRestoreRequest: mutation("create"), useAcceptRestoreRequest: mutation("accept"),
      useDeclineRestoreRequest: mutation("decline"), useCancelRestoreRequest: mutation("cancel"),
      useRestoreCouple: mutation("restore"),
    };
    if (name.endsWith("/relationshipCache")) return { getPrivateCacheEpoch: () => epoch };
    if (name.endsWith("/ThemeContext")) return { useTheme: () => ({ colors: {} }), useThemedStyles: () => ({}) };
    if (name.endsWith("/extractDetail")) return { extractDetail: (error) => error?.detail ?? error?.message ?? null };
    if (name.endsWith("/DialogProvider")) return { useDialog: () => ({ confirm: (options) => { calls.confirmations.push(options); return confirm(); } }) };
    if (name.endsWith("/useToast")) return { useToast: () => ({ show: (value) => calls.toasts.push(value) }) };
    if (name === "expo-router") return { router: { push: (route) => calls.routes.push(route) } };
    return new Proxy({}, { get: (_object, key) => key === "StyleSheet" ? { create: (value) => value } : String(key) });
  };
  const card = load("./RestoreConnectionCard.tsx", requireLocal).RestoreConnectionCard;
  const notice = load("./RestoreRequestNotice.tsx", requireLocal).RestoreRequestNotice;
  let tree = null;
  const walk = (node, visit) => {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, visit));
    if (node === null || node === undefined || typeof node === "boolean") return;
    if (typeof node !== "object") return visit(null, String(node));
    visit(node, null);
    walk(node.props?.children, visit);
  };
  return {
    calls, query, scopeChange: () => { epoch++; },
    render: () => { si = ri = 0; tree = card(); return tree; },
    renderNotice: () => { tree = notice(); return tree; },
    button: (label) => { let found; walk(tree, (node) => { if (node?.type === "Button" && node.props.label === label) found = node.props; }); return found; },
    buttons: () => { const labels = []; walk(tree, (node) => { if (node?.type === "Button") labels.push(node.props.label); }); return labels; },
    prop: (type, key) => { let found; walk(tree, (node) => { if (node?.type === type) found ??= node.props[key]; }); return found; },
    text: () => { let all = ""; walk(tree, (_node, text) => { if (text !== null) all += text; }); return all; },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("1: without a request the user can only ask, and is told what asking means", async () => {
  const s = setup(); s.render();
  assert.deepEqual(s.buttons(), ["Geri bağlanma isteği gönder"]);
  assert.match(s.text(), /Deniz ile olan bağlantın arşivlendi.*onayı gerekiyor/);
  s.button("Geri bağlanma isteği gönder").onPress(); await settle();
  assert.equal(s.calls.create, 1); assert.equal(s.calls.restore, 0);
  assert.match(s.calls.confirmations[0].description, /e-posta.*14 gün.*Kabul etmezse bağlantı kurulmaz.*Kişisel anılarınız kişisel kalır/);
});

test("2: an outgoing request shows its deadline and can be withdrawn", async () => {
  const s = setup({ data: { ...base, request: request("outgoing") } }); s.render();
  assert.equal(s.prop("GlassmorphicCard", "title"), "Yanıt bekleniyor");
  assert.match(s.text(), new RegExp(String(new Date(future(13)).getFullYear())));
  assert.deepEqual(s.buttons(), ["İsteği geri çek"]);
  s.button("İsteği geri çek").onPress(); await settle();
  assert.equal(s.calls.cancel, 1); assert.equal(s.calls.create, 0);
  assert.match(s.calls.confirmations[0].description, /gönderdiğin günden itibaren 7 gün geçmeden/);
});

for (const [label, action] of [["Kabul et", "accept"], ["Reddet", "decline"]]) {
  test(`3: an incoming request is confirmed before "${label}"`, async () => {
    const s = setup({ data: { ...base, request: request("incoming") } }); s.render();
    assert.equal(s.prop("GlassmorphicCard", "title"), "Deniz yeniden bağlanmak istiyor");
    assert.deepEqual(s.buttons(), ["Kabul et", "Reddet"]);
    s.button(label).onPress(); await settle();
    assert.equal(s.calls.confirmations.length, 1);
    assert.equal(s.calls[action], 1);
    assert.equal(s.calls.accept + s.calls.decline, 1);
    assert.equal(s.calls.toasts.length, 1);
    assert.deepEqual(s.calls.sent, [[action, "old"]]);
  });
  test(`3: "${label}" answers the request shown when the dialog opened, not one that arrived behind it`, async () => {
    const detail = "Bu istek artık geçerli değil. Güncel durumu kontrol et.";
    let answer;
    const s = setup({
      data: { ...base, request: request("incoming") },
      confirm: () => new Promise((resolve) => { answer = resolve; }),
      results: { [action]: () => { throw Object.assign(new Error(detail), { status: 409, detail }); } },
    });
    s.render(); s.button(label).onPress();
    s.query.data = { ...base, archived_couple_id: "other", partner: { full_name: "Ece" }, request: request("incoming") };
    s.render(); answer(true); await settle(); s.render();
    assert.deepEqual(s.calls.sent, [[action, "old"]]);
    assert.equal(s.prop("ErrorBanner", "message"), detail);
    assert.equal(s.calls.toasts.length, 0);
    assert.equal(s.prop("GlassmorphicCard", "title"), "Ece yeniden bağlanmak istiyor");
    s.button(label).onPress(); answer(true); await settle();
    assert.deepEqual(s.calls.sent[1], [action, "other"], "a new tap answers the request now on screen");
  });
  test(`3: canceling the "${label}" confirmation answers nothing`, async () => {
    const s = setup({ data: { ...base, request: request("incoming") }, confirm: async () => false }); s.render();
    s.button(label).onPress(); await settle();
    assert.equal(s.calls.accept + s.calls.decline, 0); assert.equal(s.calls.toasts.length, 0);
    s.render(); s.button(label).onPress(); await settle();
    assert.equal(s.calls.confirmations.length, 2, "a canceled dialog must release the lock");
  });
}

test("4: a declined request shows when to retry and offers no button until then", () => {
  const s = setup({ data: { ...base, request: request("outgoing", "declined", future(20)) } }); s.render();
  assert.equal(s.prop("GlassmorphicCard", "title"), "İsteğin reddedildi");
  assert.match(s.text(), /Yeniden istek gönderebileceğin tarih: .*20\d\d/);
  assert.deepEqual(s.buttons(), []);
  const over = setup({ data: { ...base, request: request("outgoing", "declined", future(-1)) } }); over.render();
  assert.deepEqual(over.buttons(), ["Geri bağlanma isteği gönder"]);
});

test("5: without a counterpart account the direct restore stays and promises private memories stay private", async () => {
  const s = setup({ data: { ...base, requires_consent: false } }); s.render();
  assert.deepEqual(s.buttons(), ["Geri Yükle"]);
  s.button("Geri Yükle").onPress(); await settle();
  assert.equal(s.calls.restore, 1); assert.equal(s.calls.create, 0);
  assert.match(s.calls.confirmations[0].description, /Kişisel anılar ortak alana taşınmaz/);
});

for (const [reason, pattern] of [["partner_re_paired", /başka biriyle eşleşmiş, geri yüklenemez/], ["self_re_paired", /Önce o bağlantıyı arşivle/]]) {
  test(`6: ${reason} explains why nothing can be restored`, () => {
    const s = setup({ data: { ...base, restorable: false, reason } }); s.render();
    assert.match(s.text(), pattern); assert.deepEqual(s.buttons(), []);
  });
}

test("no archived couple renders nothing; a failed read can be retried", () => {
  assert.equal(setup({ data: { ...base, restorable: false, reason: "no_archived_couple" } }).render(), null);
  assert.equal(setup({ data: undefined }).render(), null);
  const s = setup({ data: undefined, isError: true }); s.render();
  s.prop("ErrorBanner", "onRetry")();
  assert.equal(s.calls.refetch, 1);
});

test("rapid taps open one confirmation and send one request", async () => {
  let answer;
  const s = setup({ data: { ...base, request: request("incoming") }, confirm: () => new Promise((resolve) => { answer = resolve; }) }); s.render();
  const accept = s.button("Kabul et"), decline = s.button("Reddet");
  accept.onPress(); accept.onPress(); decline.onPress();
  assert.equal(s.calls.confirmations.length, 1);
  answer(true); await settle();
  assert.equal(s.calls.accept, 1); assert.equal(s.calls.decline, 0);
});

test("a pending answer disables both buttons", () => {
  const s = setup({ data: { ...base, request: request("incoming") }, pending: ["accept"] }); s.render();
  assert.equal(s.button("Kabul et").loading, true);
  assert.equal(s.button("Reddet").disabled, true);
});

test("the server's reason stays visible after a rejected action and can be retried", async () => {
  const detail = "Yeni istek göndermek için biraz beklemelisin.";
  const s = setup({ results: { create: () => { throw Object.assign(new Error(detail), { status: 429, detail }); } } }); s.render();
  s.button("Geri bağlanma isteği gönder").onPress(); await settle(); s.render();
  assert.equal(s.prop("ErrorBanner", "message"), detail);
  assert.equal(s.calls.toasts.length, 0);
  s.button("Geri bağlanma isteği gönder").onPress(); await settle();
  assert.equal(s.calls.create, 2);
});

test("an older server without the endpoint shows a readable message", async () => {
  const s = setup({ results: { create: () => { throw Object.assign(new Error("Not Found"), { status: 404, detail: "Not Found" }); } } }); s.render();
  s.button("Geri bağlanma isteği gönder").onPress(); await settle(); s.render();
  assert.match(s.prop("ErrorBanner", "message"), /şu an gönderilemiyor/);
});

test("a confirmation opened for a previous account or partner sends nothing", async () => {
  let answer;
  const s = setup({ data: { ...base, request: request("incoming") }, confirm: () => new Promise((resolve) => { answer = resolve; }) }); s.render();
  s.button("Kabul et").onPress(); s.scopeChange(); answer(true); await settle();
  assert.equal(s.calls.accept, 0);
});

test("the feed notice appears only for an unpaired user's incoming request and opens pairing", () => {
  const incoming = { ...base, request: request("incoming") };
  const s = setup({ data: incoming }); s.renderNotice();
  assert.equal(s.prop("ListRow", "title"), "Deniz yeniden bağlanmak istiyor");
  s.prop("ListRow", "onPress")();
  assert.deepEqual(s.calls.routes, ["/(protected)/pairing"]);
  assert.equal(setup({ data: { ...base, request: request("outgoing") } }).renderNotice(), null);
  assert.equal(setup({ data: base }).renderNotice(), null);
  for (const couple of [{ id: "active" }, undefined]) {
    const paired = setup({ data: incoming, couple });
    assert.equal(paired.renderNotice(), null);
    assert.deepEqual(paired.calls.enabled, [false], "no request before the user is known to be unpaired");
  }
});
