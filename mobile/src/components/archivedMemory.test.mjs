import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const LABEL = "Eski bağlantıdan · yalnız sen görürsün";

function load(path, requireLocal) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
  return module.exports;
}

function cardText(memory) {
  const { TimelineCard } = load("./TimelineCard.tsx", (name) => {
    if (name === "react") return { useEffect() {}, useMemo: (factory) => factory() };
    if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
    if (name.endsWith("/archivedMemory")) return load("../constants/archivedMemory.ts", () => ({}));
    if (name.endsWith("/ThemeContext")) return { useTheme: () => ({ colors: {} }), useThemedStyles: () => ({}) };
    if (name.endsWith("/theme")) return { overlay: {}, gradients: {}, spacing: {}, radius: {}, fontSize: {}, fontFamily: {}, shadows: {} };
    if (name.endsWith("/useCouple")) return { useCoupleQuery: () => ({ data: null }) };
    if (name.endsWith("/useReverseGeocode")) return { useReverseGeocode: () => ({ address: null }) };
    if (name === "react-native-reanimated") return { useSharedValue: (value) => ({ value }), useAnimatedStyle: () => ({}), default: { View: "Animated.View" } };
    return new Proxy({}, { get: (_object, key) => key === "StyleSheet" ? { create: (value) => value } : String(key) });
  });
  let text = "";
  const visit = (node) => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (typeof node === "string") text += `${node}\n`;
    else if (node && typeof node === "object") visit(node.props?.children);
  };
  visit(TimelineCard({ memory, side: "left", isFirst: true, isLast: true, delay: 0, onPress() {} }));
  return text;
}

const memory = { id: "m", author_id: "me", text: "Eski not", happened_at: "2024-05-01T10:00:00.000Z", media: [], comments: [] };
const photo = [{ id: "p", media_type: "photo", url: "https://unit.test/p", thumbnail_url: null }];

for (const media of [[], photo]) {
  test(`the ${media.length ? "photo" : "note"} card labels only archived memories`, () => {
    assert.ok(cardText({ ...memory, media, archived: true }).includes(LABEL));
    assert.ok(cardText({ ...memory, media, archived: true }).includes("Eski not"));
    assert.ok(!cardText({ ...memory, media, archived: false }).includes(LABEL));
    assert.ok(!cardText({ ...memory, media }).includes(LABEL));
  });
}
