export default {
  $schema: "../node_modules/oxlint/configuration_schema.json",
  jsPlugins: ["../typescript/plugin/index.mjs"],
  rules: {
    "jigo/no-controlled-inputs": "error",
    "jigo/no-flatlist": "error",
    "jigo/no-expo-params": "error",
    "jigo/no-focus-effect": "error",
    "jigo/no-rn-safe-area-view": "error",
    "jigo/no-keyboard-listener": "error",
    "jigo/no-stylesheet": "error",
  },
};
