import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup(path, { gate = "paired", item = null } = {}) {
  const states = [], previousDeps = [], effects = [];
  let stateIndex = 0, effectIndex = 0, epoch = 1;
  const context = { gate, couple: gate === "paired" ? { id: "current-couple", members: [] } : null };
  const calls = { chosen: [], created: [], updated: [], proofEnabled: [] };
  const react = {
    useState(initial) { const i = stateIndex++; if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], (next) => { states[i] = typeof next === "function" ? next(states[i]) : next; }]; },
    useMemo: (fn) => fn(),
    useLayoutEffect(fn, deps) { const i = effectIndex++; if (!previousDeps[i] || deps.some((value, n) => value !== previousDeps[i][n])) { previousDeps[i] = deps; effects.push(fn); } },
  };
  function load(url) {
    if (!existsSync(url)) return {};
    const module = { exports: {} };
    const code = ts.transpileModule(readFileSync(url, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
    return module.exports;
  }
  const mutation = (list) => ({ mutate(data, options) { list?.push(data); options?.onSuccess?.(); }, reset() {} });
  const query = { items: item ? [item] : [], data: [], isLoading: false, isError: false, refetch() {} };
  function requireLocal(name) {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return { jsx: (type, props, key) => ({ type, props, key }), jsxs: (type, props, key) => ({ type, props, key }), Fragment: "Fragment" };
    if (name.endsWith("/activityIdeas")) return load(new URL("../data/activityIdeas.ts", import.meta.url));
    if (name.endsWith("/ThemeContext")) return { useThemedStyles: () => ({}), useTheme: () => ({ colors: {} }) };
    if (name.endsWith("/theme")) return { spacing: {} };
    if (name.endsWith("/relationshipCache")) return { getPrivateCacheEpoch: () => epoch };
    if (name.endsWith("/useCoupleGate")) return { useCoupleGate: () => ({ ...context, isLoading: false, refetch() {} }) };
    if (name.endsWith("/useBucketList")) return {
      useBucketListQuery: () => query,
      useProofMemoriesQuery: (enabled) => { calls.proofEnabled.push(enabled); return { data: [] }; },
      useCreateBucketItem: () => mutation(calls.created), useUpdateBucketItem: () => mutation(calls.updated),
      useArchiveBucketItem: mutation, useUnarchiveBucketItem: mutation, useDeleteBucketItem: mutation,
      useCompleteBucketItem: mutation, useUncompleteBucketItem: mutation,
    };
    if (name.endsWith("/DialogProvider")) return { useDialog: () => ({ confirm: async () => true }) };
    if (name.endsWith("/confirmPrivateAction")) return { confirmPrivateAction: async () => {} };
    if (name.endsWith("/useConfetti")) return { useConfetti: () => ({ showConfetti: false, triggerConfetti() {}, dismissConfetti() {} }) };
    if (name.endsWith("/extractDetail")) return { extractDetail: () => null };
    if (name.endsWith("/dateMask")) return { formatDateDMY: (value) => value };
    if (name.endsWith("/sheet/Sheet")) return { Sheet: Object.assign("Sheet", { Body: "SheetBody" }) };
    if (name === "react-native") return { StyleSheet: { create: (value) => value }, Text: "Text", View: "View", ScrollView: "ScrollView", TextInput: "TextInput", Platform: { OS: "android" } };
    if (name === "react-native-reanimated") return { __esModule: true, default: { View: "AnimatedView" }, FadeInDown: { delay: () => ({ springify: () => ({ damping: () => ({}) }) }) } };
    if (name === "@react-navigation/bottom-tabs") return { useBottomTabBarHeight: () => 64 };
    if (name === "expo-router") return { router: { push() {} } };
    return new Proxy({}, { get: (_target, key) => String(key) });
  }
  const module = load(new URL(path, import.meta.url));
  const component = module.default ?? module.ActivityIdeas ?? module.BucketItemForm;
  function render(props = {}) { stateIndex = effectIndex = 0; return component?.({ onChoose: (idea) => calls.chosen.push(idea), ...props }); }
  function find(tree, predicate) {
    if (!tree || typeof tree !== "object") return null;
    if (predicate(tree.props ?? {}, tree)) return tree.props;
    for (const child of [tree.props?.children].flat(Infinity)) { const match = find(child, predicate); if (match) return match; }
    return null;
  }
  return { render, find, calls, context, nextEpoch: () => { epoch++; }, flushEffects: () => effects.splice(0).forEach((fn) => fn()) };
}

test("idea filters show an actionable empty result and can be cleared", () => {
  const s = setup("./ActivityIdeas.tsx");
  assert.ok(s.render(), "local ideas must render without a query or API provider");
  for (const label of ["30 dk ve altı", "Evde", "Düşük bütçe", "Uzaktan"]) {
    s.find(s.render(), (props) => props.accessibilityLabel === `Filtre: ${label}`).onPress();
  }
  assert.ok(s.find(s.render(), (props) => props.children === "Bu filtrelerle fikir bulunamadı. Bir filtreyi kaldırabilir ya da hepsini temizleyebilirsin."));
  s.find(s.render(), (props) => props.accessibilityLabel === "Fikir filtrelerini temizle").onPress();
  assert.ok(s.find(s.render(), (props) => props.accessibilityLabel?.startsWith("Hedef olarak düzenle:")));
  assert.deepEqual(s.calls.chosen, []);
});
test("an idea is chosen only by its explicit edit action", () => {
  const s = setup("./ActivityIdeas.tsx");
  assert.ok(s.render());
  assert.deepEqual(s.calls.chosen, []);
  s.find(s.render(), (props) => props.accessibilityLabel?.startsWith("Hedef olarak düzenle:")).onPress();
  assert.equal(s.calls.chosen.length, 1);
  assert.equal(s.calls.chosen[0].id, "iki-fincan");
});
test("the catalogue initially renders six ideas and expands only after an explicit request", () => {
  const s = setup("./ActivityIdeas.tsx");
  function count(tree) {
    if (!tree || typeof tree !== "object") return 0;
    return (tree.props?.accessibilityLabel?.startsWith("Hedef olarak düzenle:") ? 1 : 0)
      + [tree.props?.children].flat(Infinity).reduce((total, child) => total + count(child), 0);
  }
  assert.equal(count(s.render()), 6);
  s.find(s.render(), (props) => props.accessibilityLabel === "Daha fazla fikir göster").onPress();
  assert.equal(count(s.render()), 12);
  s.find(s.render(), (props) => props.accessibilityLabel === "Filtre: Evde").onPress();
  assert.equal(count(s.render()), 6);
  assert.deepEqual(s.calls.chosen, []);
});
test("choosing a catalogue idea opens the existing editable form without creating a target", () => {
  const s = setup("../../app/(protected)/(tabs)/bucket.tsx");
  s.render(); s.flushEffects();
  const open = s.find(s.render(), (props) => props.accessibilityLabel === "Birlikte yapılacak fikirleri göster");
  assert.ok(open, "the existing bucket screen must offer local ideas");
  open.onPress();
  const chooser = s.find(s.render(), (_props, node) => node.type === "ActivityIdeas");
  chooser.onChoose({ id: "local-idea", title: "Yerel fikir", description: "Düzenlenebilir öneri", tags: ["home"], minutes: 20 });
  assert.deepEqual(s.calls.created, []);
  const form = s.find(s.render(), (_props, node) => node.type === "BucketItemForm");
  assert.deepEqual(form.initialValues, { title: "Yerel fikir", type: "activity", description: "Düzenlenebilir öneri", target_date: null, latitude: null, longitude: null });
  form.onSubmit({ ...form.initialValues, title: "Kendi başlığım" });
  assert.equal(s.calls.created.length, 1);
  assert.equal(s.calls.created[0].title, "Kendi başlığım");
  assert.equal("couple_id" in s.calls.created[0] || "owner_profile_id" in s.calls.created[0], false);
  assert.ok(s.calls.proofEnabled.every((enabled) => !enabled));
});
test("an old idea action cannot open or submit a form after the private scope changes", () => {
  const s = setup("../../app/(protected)/(tabs)/bucket.tsx");
  s.render(); s.flushEffects();
  const open = s.find(s.render(), (props) => props.accessibilityLabel === "Birlikte yapılacak fikirleri göster");
  assert.ok(open); open.onPress();
  const chooser = s.find(s.render(), (_props, node) => node.type === "ActivityIdeas");
  s.nextEpoch();
  chooser.onChoose({ id: "old", title: "Önceki hesap fikri", description: "yerel", tags: [], minutes: 10 });
  s.render(); s.flushEffects();
  assert.equal(s.find(s.render(), (props) => props.title === "Yeni Hedef").isOpen, false);
  assert.deepEqual(s.calls.created, []);
});
test("a captured idea form submission cannot create a target for a newer private scope", () => {
  const s = setup("../../app/(protected)/(tabs)/bucket.tsx");
  s.render(); s.flushEffects();
  s.find(s.render(), (props) => props.accessibilityLabel === "Birlikte yapılacak fikirleri göster").onPress();
  s.find(s.render(), (_props, node) => node.type === "ActivityIdeas").onChoose({ id: "old", title: "Fikrim", description: "yerel", tags: [], minutes: 10 });
  const form = s.find(s.render(), (_props, node) => node.type === "BucketItemForm");
  s.nextEpoch();
  form.onSubmit(form.initialValues);
  assert.deepEqual(s.calls.created, []);
  s.render(); s.flushEffects();
  assert.equal(s.find(s.render(), (_props, node) => node.type === "BucketItemForm").initialValues, undefined);
});
test("solo and unknown relationship states cannot use an idea to create a shared target", () => {
  for (const gate of ["solo", "loading"]) {
    const s = setup("../../app/(protected)/(tabs)/bucket.tsx", { gate });
    s.render(); s.flushEffects();
    assert.equal(s.find(s.render(), (props) => props.accessibilityLabel === "Birlikte yapılacak fikirleri göster"), null);
    s.find(s.render(), (_props, node) => node.type === "BucketItemForm").onSubmit({ title: "Fikrim", type: "activity" });
    assert.deepEqual(s.calls.created, []);
  }
});
test("existing bucket item edit values take precedence and idea form defaults have no date or location", () => {
  const item = { id: "existing", title: "Var olan hedef", type: "place", status: "planned", target_date: "2030-01-02", latitude: 41, longitude: 29 };
  const s = setup("../../app/(protected)/(tabs)/bucket.tsx", { item });
  s.render(); s.flushEffects();
  s.find(s.render(), (props) => props.item?.id === item.id).onPress(item);
  assert.deepEqual(s.find(s.render(), (_props, node) => node.type === "BucketItemForm").initialValues, item);
  const form = setup("./BucketItemForm.tsx");
  const submitted = [];
  const props = { initialValues: { title: "Fikrim", type: "activity" }, onSubmit: (data) => submitted.push(data), onCancel() {}, submitLabel: "Ekle" };
  form.find(form.render(props), (values) => values.accessibilityLabel === "Ekle").onPress();
  assert.deepEqual(submitted[0], { title: "Fikrim", type: "activity", description: null, target_date: null, latitude: null, longitude: null });
});
