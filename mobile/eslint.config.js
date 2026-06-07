// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    files: ["scripts/**/*.js", "src/**/*.test.mjs"],
    languageOptions: {
      globals: {
        Buffer: "readonly",
        __dirname: "readonly",
        console: "readonly",
        process: "readonly",
      },
    },
  },
  {
    files: [
      "app/(protected)/(tabs)/map.tsx",
      "app/(protected)/memory-detail.tsx",
      "src/components/LocationPicker.tsx",
    ],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  }
]);
