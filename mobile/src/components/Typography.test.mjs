import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
function setup() {
  let palette = { primary: "#111111", muted: "#777777" };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL("./Typography.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const require = (name) => {
    if (name === "react-native") return { Text: "Text" };
    if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }) };
    if (name.includes("ThemeContext")) return { useTheme: () => ({ textColors: palette }) };
    if (name.includes("constants/theme")) return { textColors: { primary: "#111111", muted: "#777777" }, fontSize: { xs: 12, sm: 14, base: 16, md: 18, lg: 24, xl: 32 }, fontFamily: {}, lineHeight: { display: (x) => x*1.2, body: (x) => x*1.5 } };
    throw new Error(name);
  };
  vm.runInThisContext(`(function(require,module,exports){${code}})`)(require,module,module.exports);
  return { components: module.exports, dark: () => { palette = { primary: "#ffffff", muted: "#cccccc" }; } };
}
test("text wrappers follow a palette change while preserving accessibility props and explicit styles", () => {
  const s = setup();
  for (const component of Object.values(s.components)) assert.equal(component({ children: "Anı" }).props.style[0].color.startsWith("#"), true);
  s.dark();
  for (const name of ["Display", "Body", "Caption"]) {
    const node = s.components[name]({ children: "Anı", tone: "primary", allowFontScaling: true, maxFontSizeMultiplier: 2, style: { color: "override" } });
    assert.equal(node.props.style[0].color, "#ffffff");
    assert.equal(node.props.style[1].color, "override");
    assert.equal(node.props.allowFontScaling, true); assert.equal(node.props.maxFontSizeMultiplier, 2);
  }
});
