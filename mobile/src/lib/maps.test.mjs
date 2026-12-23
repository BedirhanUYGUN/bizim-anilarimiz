import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(path, requireLocal) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
  return module.exports;
}

function configured({ os = "android", environment = "standalone", extra }) {
  return load("./maps.ts", (name) => name === "expo-constants"
    ? { __esModule: true, default: { executionEnvironment: environment, expoConfig: extra === undefined ? null : { extra } } }
    : { Platform: { OS: os } }).mapsConfigured;
}

test("only an Android build with a key, iOS and Expo Go may create a native map", () => {
  assert.equal(configured({ extra: { googleMapsConfigured: true } }), true);
  assert.equal(configured({ extra: { googleMapsConfigured: false } }), false);
  assert.equal(configured({ extra: {} }), false);
  assert.equal(configured({}), false, "an unreadable config must not risk a native crash");
  assert.equal(configured({ os: "ios" }), true);
  assert.equal(configured({ environment: "storeClient" }), true);
});

const pin = { memory_id: "m1", latitude: 41, longitude: 29, happened_at: "2026-10-20T12:00:00Z", caption: "Sahil" };
const memory = { id: "m1", author_id: "user", happened_at: pin.happened_at, text: "Anı", media: [], comments: [], latitude: 41, longitude: 29 };

/** Renders a screen once and returns every element it created. */
function render(path, pick, { mapsConfigured, props, pins = [pin] }) {
  const routes = [];
  const query = (data) => () => ({ data, items: [], memories: [], isLoading: false, isError: false, error: null, refetch() {} });
  const element = (type, elementProps) => ({ type, props: elementProps });
  const requireLocal = (name) => {
    if (name === "react") return {
      useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
      useRef: (initial) => ({ current: initial }), useMemo: (make) => make(), useCallback: (fn) => fn,
      useEffect() {}, useLayoutEffect() {},
    };
    if (name === "react/jsx-runtime") return { jsx: element, jsxs: element, Fragment: "Fragment" };
    if (name === "react-native") return {
      StyleSheet: { create: (value) => value, absoluteFillObject: {} }, Platform: { OS: "android" },
      Animated: { Value: class { setValue() {} interpolate() {} }, View: "Animated.View" },
      Text: "Text", View: "View", ScrollView: "ScrollView", Pressable: "Pressable", Modal: "Modal", ActivityIndicator: "ActivityIndicator",
    };
    if (name === "react-native-maps") return { __esModule: true, default: "MapView", Marker: "Marker" };
    if (name === "react-native-map-clustering") return { __esModule: true, default: "MapView" };
    if (name === "react-native-reanimated") return { __esModule: true, default: { View: "Animated.View" }, FadeInDown: { delay: () => ({ springify: () => ({ damping() {} }) }) } };
    if (name === "expo-router") return { useLocalSearchParams: () => ({ id: "m1" }), useNavigation: () => ({}), router: { push: (route) => routes.push(route) } };
    if (name === "react-native-safe-area-context") return { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }), SafeAreaView: "SafeAreaView" };
    if (name === "@react-navigation/native") return { usePreventRemove() {} };
    if (name === "@react-navigation/bottom-tabs") return { useBottomTabBarHeight: () => 60 };
    if (name.endsWith("/lib/maps")) return { mapsConfigured };
    if (name.endsWith("/relationshipCache")) return { getPrivateCacheEpoch: () => 0 };
    if (name.endsWith("/ThemeContext")) return { useTheme: () => ({ colors: {}, shadows: {} }), useThemedStyles: () => ({}) };
    if (name.endsWith("/AuthContext")) return { useAuth: () => ({ session: { user: { id: "user" } } }) };
    if (name.endsWith("/useMemories")) return new Proxy({ useMemoryMapQuery: query(pins), useMemoriesQuery: query([]), useMemoryDetailQuery: query(memory) },
      { get: (known, key) => known[key] ?? (() => ({ mutate() {} })) });
    if (name.endsWith("/useBucketList")) return { useBucketListQuery: query([]) };
    if (name.endsWith("/useCouple")) return { useCoupleQuery: query(null) };
    if (name.endsWith("/useMemoryDraft")) return { useMemoryDraft: () => ({ ready: true, draft: null }) };
    if (name.endsWith("/DialogProvider")) return { useDialog: () => ({}) };
    if (name.endsWith("/useToast")) return { useToast: () => ({ show() {} }) };
    if (name.endsWith("/extractDetail")) return { extractDetail: () => null };
    if (name.endsWith("/validation")) return { parseCoordinatePair: () => null, hasCoordinatePair: () => true };
    return new Proxy({}, { get: (_target, key) => String(key) });
  };
  const tree = load(path, requireLocal)[pick](props ?? {});
  const elements = [];
  let text = "";
  (function walk(node) {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") { elements.push(node); walk(node.props?.children); }
    else if (typeof node === "string" || typeof node === "number") text += node;
  })(tree);
  return { text, routes, all: (type) => elements.filter((item) => item.type === type), byLabel: (label) => elements.find((item) => item.props?.accessibilityLabel === label) };
}

const MAP = "../../app/(protected)/(tabs)/map.tsx";
const DETAIL = "../../app/(protected)/memory-detail.tsx";
const PICKER = "../components/LocationPicker.tsx";

test("without a key the map tab explains itself and still lists located memories", () => {
  const screen = render(MAP, "default", { mapsConfigured: false });
  assert.equal(screen.all("MapView").length, 0);
  assert.match(screen.text, /Harita bu sürümde kapalı.*Google Maps anahtarı/);
  assert.match(screen.text, /1 konumlu anı bulundu.*Sahil/);
  assert.doesNotMatch(screen.text, /npx expo install/);
});

test("without a key an empty map tab still offers to create a memory", () => {
  const screen = render(MAP, "default", { mapsConfigured: false, pins: [] });
  assert.equal(screen.all("MapView").length, 0);
  screen.all("EmptyState")[0].props.onAction();
  assert.deepEqual(screen.routes, ["/(protected)/create-memory"]);
});

test("without a key the location picker opens no map but a saved location can be removed", () => {
  const changes = [];
  const onChange = (value) => changes.push(value);
  const empty = render(PICKER, "LocationPicker", { mapsConfigured: false, props: { value: null, onChange } });
  assert.equal(empty.all("MapView").length + empty.all("Modal").length, 0);
  assert.match(empty.text, /Harita bu sürümde kapalı/);
  assert.equal(empty.byLabel("Konumu kaldır"), undefined);
  const saved = render(PICKER, "LocationPicker", { mapsConfigured: false, props: { value: { latitude: 41, longitude: 29 }, onChange } });
  assert.equal(saved.all("MapView").length, 0);
  assert.match(saved.text, /Kayıtlı konum: 41\.0000, 29\.0000/);
  saved.byLabel("Konumu kaldır").props.onPress();
  assert.deepEqual(changes, [null]);
});

test("without a key memory detail omits the preview map and keeps the memory", () => {
  const screen = render(DETAIL, "default", { mapsConfigured: false });
  assert.equal(screen.all("MapView").length, 0);
  assert.match(screen.text, /Anı/);
});

test("with a key every screen still renders its map", () => {
  const value = { latitude: 41, longitude: 29 };
  assert.equal(render(MAP, "default", { mapsConfigured: true }).all("MapView").length, 1);
  assert.equal(render(PICKER, "LocationPicker", { mapsConfigured: true, props: { value, onChange() {} } }).all("MapView").length, 2);
  assert.equal(render(DETAIL, "default", { mapsConfigured: true }).all("MapView").length, 1);
});
