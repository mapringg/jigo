export default {
  $schema: "../node_modules/oxlint/configuration_schema.json",
  jsPlugins: ["../typescript/plugin/index.mjs"],
  rules: {
    "jigo/no-implicit-status": "error",
    "jigo/no-loose-handlers": "error",
    "jigo/no-nested-paths": "error",
    "jigo/no-public-openapi": "error",
    "jigo/no-stray-mounts": "error",
    "jigo/no-thin-services": "error",
    "jigo/no-undescribed-routes": "error",
    "jigo/no-unknown-methods": "error",
    "jigo/no-unlimited-bodies": "error",
    "jigo/no-unvalidated-input": "error",
    "jigo/no-upstream-fetch": "error",
    "jigo/no-raw-hono": "error",
    "jigo/no-hono-factory": "error",
    "jigo/no-raw-validator": "error",
    "jigo/no-openapi-validator": "error",
    "jigo/no-direct-db": "error",
    "jigo/no-on-error": "error",
    "jigo/no-not-found": "error",
    "jigo/no-public-routes": "error",
    "jigo/no-app-request": "error",
  },
  overrides: [
    {
      why: "One function may register all of an area's tools; no-loose-handlers limits every other function there.",
      files: ["**/src/features/*/tools.ts"],
      excludeFiles: ["**/src/features/tools/tools.ts"],
      rules: {
        "eslint/max-statements": "off",
        "eslint/max-lines-per-function": "off",
      },
    },
    {
      why: "src/app.ts registers every route in one chain.",
      files: ["**/src/app.ts"],
      rules: {
        "eslint/max-lines-per-function": "off",
      },
    },
    {
      why: "onError and notFound are Hono hooks, not DOM events.",
      files: ["**/apps/api/**"],
      rules: {
        "unicorn/prefer-add-event-listener": "off",
      },
    },
  ],
  off: {},
};
