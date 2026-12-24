export default {
  $schema: "../node_modules/oxlint/configuration_schema.json",
  plugins: ["react", "jsx-a11y"],
  jsPlugins: ["../typescript/plugin/index.mjs", "@shadcn/lint"],
  settings: {
    shadcn: {
      ui: "#/components/ui",
    },
  },
  categories: {
    correctness: "error",
    suspicious: "error",
    perf: "error",
    style: "error",
    restriction: "error",
    pedantic: "error",
  },
  rules: {
    "jigo/no-stored-liff-token": "error",
    "jigo/no-custom-params": "error",
    "jigo/no-multiple-reducers": "error",
    "jigo/no-use-state": "error",
    "jigo/no-forward-ref": "error",
    "jigo/no-use-effect": "error",
    "jigo/no-external-store": "error",
    "jigo/no-non-suspense-query": "error",
    "jigo/no-direct-query": "error",
    "jigo/no-stray-query-options": "error",
    "jigo/no-direct-fetch": "error",
    "jigo/no-set-cookie": "error",
    "jigo/no-document-cookie": "error",
    "jigo/no-raw-primitives": "error",
    "jigo/no-url-search-params": "error",
    "jigo/no-search-params": "error",
    "jigo/no-use-search": "error",
    "jigo/no-client-refresh": "error",
    "jigo/no-route-data": "error",
    "jigo/no-plain-action-props": "error",
    "jigo/no-detached-skeleton": "error",
    "shadcn/no-restyle": [
      "error",
      {
        allow: ["layout"],
      },
    ],
    "shadcn/no-raw-colors": "error",
    "shadcn/no-arbitrary-values": "error",
    "shadcn/no-inline-styles": "error",
    "shadcn/no-unknown-classes": "error",
    "shadcn/require-static-classes": "error",
    "react/jsx-no-literals": [
      "error",
      {
        restrictedAttributes: ["placeholder", "aria-label", "title", "alt"],
        allowedStrings: ["", "-", "–", "—", "/", "|", "·", "•", ":", ",", ".", "…", "(", ")", "+", "×", "%", "#", "*"],
      },
    ],
    "react/no-unstable-nested-components": [
      "error",
      {
        allowAsProps: true,
      },
    ],
    "react/jsx-filename-extension": [
      "error",
      {
        extensions: [".tsx"],
      },
    ],
  },
  off: {
    "react/forbid-component-props": "shadcn components take `className` for layout, which `shadcn/no-restyle` allows.",
    "react/jsx-max-depth": "Nesting follows the layout; splitting components to cut depth adds files without meaning.",
    "react/jsx-props-no-spreading": "shadcn components in `components/ui` spread their props onto the primitive.",
    "react/react-in-jsx-scope": "The `react-jsx` transform imports React itself.",
    "react/incompatible-library":
      "Reports third-party hooks such as TanStack Virtual that apps have no alternative to.",
  },
  overrides: [
    {
      why: "The files in components/ui define the components and their variants.",
      files: ["**/components/ui/**"],
      rules: {
        "shadcn/no-restyle": "off",
        "shadcn/require-static-classes": "off",
      },
    },
    {
      why: "Plain TypeScript and JavaScript files hold no components.",
      files: ["**/*.ts", "**/*.mts", "**/*.cts", "**/*.js", "**/*.mjs", "**/*.cjs"],
      rules: {
        "react/function-component-definition": "off",
        "react/no-multi-comp": "off",
        "react/display-name": "off",
      },
    },
    {
      why: "An API area's tools.ts is API code; features/tools/tools.ts may also belong to a web feature named tools.",
      files: ["**/src/features/*/tools.ts"],
      excludeFiles: ["**/src/features/tools/tools.ts"],
      rules: {
        "react/rules-of-hooks": "off",
        "react/exhaustive-deps": "off",
      },
    },
    {
      why: "In API code, use* names are Hono middleware, not hooks.",
      files: [
        "**/apps/api/**",
        "**/src/features/*/routes.ts",
        "**/src/features/*/schema.ts",
        "**/src/features/*/db.ts",
        "**/src/features/*/service.ts",
        "**/src/middleware/**",
        "**/src/infra/**",
        "**/src/upstreams/**",
        "**/src/app.ts",
        "**/src/factory.ts",
        "**/src/server.ts",
      ],
      rules: {
        "react/rules-of-hooks": "off",
        "react/exhaustive-deps": "off",
      },
    },
  ],
};
