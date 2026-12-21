export default {
  $schema: "../node_modules/oxlint/configuration_schema.json",
  jsPlugins: ["../typescript/plugin/index.mjs"],
  rules: {
    "jigo/no-astro-env": "error",
  },
};
