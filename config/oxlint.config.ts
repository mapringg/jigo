import { rootScripts } from "../src/rules/file/places.ts";

const off = (...rules: string[]) =>
  Object.fromEntries(rules.map((rule) => [rule, "off"]));

const losesToAStricterRule = off(
  "no-ternary",
  "no-void",
  "require-await",
  "typescript/require-await",
  "import/no-named-export",
  "import/prefer-default-export",
  "node/no-top-level-await",
  "unicorn/no-useless-undefined",
  "typescript/non-nullable-type-assertion-style",
  "typescript/strict-void-return",
  "vitest/no-importing-vitest-globals",
  "vitest/prefer-to-be-truthy",
  "vitest/prefer-to-be-falsy",
  "vitest/prefer-called-times",
);
const bansModernCode = off(
  "oxc/no-async-await",
  "oxc/no-optional-chaining",
  "oxc/no-rest-spread-properties",
  "oxc/no-map-spread",
  "import/no-nodejs-modules",
  "react/react-in-jsx-scope",
);
const notOurStyle = off(
  "no-undefined",
  "unicorn/no-null",
  "no-magic-numbers",
  "id-length",
  "sort-keys",
  "no-underscore-dangle",
  "import/group-exports",
  "import/exports-last",
  "react/forbid-component-props",
  "react/jsx-max-depth",
  "react/jsx-props-no-spreading",
  "vitest/require-hook",
  "vitest/require-test-timeout",
  "vitest/require-top-level-describe",
);
const misreadsOurLibraries = off(
  "promise/prefer-await-to-then",
  "promise/valid-params",
  "unicorn/prefer-top-level-await",
  "node/callback-return",
  "typescript/prefer-readonly-parameter-types",
  "unicorn/require-post-message-target-origin",
  "vitest/no-standalone-expect",
);
const coveredByTheFormatter = off(
  "sort-imports",
  "max-lines-per-function",
  "max-statements",
);
const coveredByTheTypeCheck = off(
  "typescript/explicit-function-return-type",
  "typescript/explicit-module-boundary-types",
  "import/namespace",
  "import/default",
  "import/no-named-as-default-member",
  "no-undef",
);
const coveredByTheLayout = off(
  "import/max-dependencies",
  "import/no-relative-parent-imports",
  "unicorn/max-nested-calls",
);
const addressValue = String.raw`^(?:[a-z\d-]*\{-?)?\$[a-z][a-zA-Z\d]*\}?(?:\.lazy)?\.tsx?$`;
const adviceNotFaults = off("react/incompatible-library", "react/todo");

export default {
  plugins: [
    "eslint",
    "typescript",
    "unicorn",
    "oxc",
    "import",
    "promise",
    "node",
    "react",
    "jsx-a11y",
    "vitest",
  ],
  jsPlugins: ["../src/rules/index.ts"],
  categories: {
    correctness: "error",
    suspicious: "error",
    pedantic: "error",
    perf: "error",
    style: "error",
    restriction: "error",
    nursery: "error",
  },
  options: { typeAware: true, typeCheck: true },
  rules: {
    "jigo/shape": "error",
    "jigo/comment": "error",
    "jigo/api": "error",
    "jigo/test": "error",
    "jigo/class": "error",
    "jigo/screen": "error",

    "bun/no-array-just-to-count": "error",
    "bun/no-negative-repeat-count": "error",
    "bun/no-unhandled-emitter-errors": "error",
    "bun/prefer-timeout-signal": "error",
    "import/no-extraneous-dependencies": "error",
    "require-atomic-updates": "error",

    ...losesToAStricterRule,
    ...bansModernCode,
    ...notOurStyle,
    ...misreadsOurLibraries,
    ...coveredByTheFormatter,
    ...coveredByTheTypeCheck,
    ...coveredByTheLayout,
    ...adviceNotFaults,
    "max-lines": ["error", 500],

    "no-warning-comments": [
      "error",
      {
        terms: ["prettier-ignore", "oxfmt-ignore", "noformat"],
        location: "anywhere",
      },
    ],
    "one-var": ["error", "never"],
    "typescript/only-throw-error": [
      "error",
      {
        allow: [
          {
            from: "package",
            package: "@tanstack/router-core",
            name: ["Redirect", "NotFoundError"],
          },
        ],
      },
    ],
    "func-style": ["error", "declaration", { allowArrowFunctions: true }],
    "typescript/consistent-type-definitions": ["error", "type"],
    "typescript/no-confusing-void-expression": [
      "error",
      { ignoreArrowShorthand: true },
    ],
    "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
    "no-empty-pattern": ["error", { allowObjectPatternsAsParameters: true }],
    "import/no-unassigned-import": [
      "error",
      { allow: ["**/*.css", "server-only", "client-only"] },
    ],
    "import/extensions": ["error", "ignorePackages"],
    "react/jsx-filename-extension": ["error", { extensions: [".tsx"] }],
    "no-restricted-imports": [
      "error",
      {
        paths: ["bun:test", "node:test", "@jest/globals"].map((name) => ({
          name,
          message:
            'Import from "vitest". Bun has it built in, and Bun checks tests that import it.',
        })),
      },
    ],
    "react/jsx-no-literals": [
      "error",
      {
        allowedStrings: [
          "",
          "-",
          "–",
          "—",
          "/",
          "|",
          "·",
          "•",
          ":",
          ",",
          ".",
          "…",
          "(",
          ")",
          "+",
          "×",
          "%",
          "#",
          "*",
        ],
      },
    ],
    "react/no-unstable-nested-components": ["error", { allowAsProps: true }],
    "vitest/consistent-test-it": [
      "error",
      { fn: "test", withinDescribe: "test" },
    ],
    "vitest/no-restricted-matchers": [
      "error",
      {
        toMatchSnapshot: "Write the expected value out.",
        toMatchInlineSnapshot: "Write the expected value out.",
        toMatchFileSnapshot: "Write the expected value out.",
        toMatchAriaSnapshot: "Write the expected value out.",
        toThrowErrorMatchingSnapshot: "Write the expected value out.",
        toThrowErrorMatchingInlineSnapshot: "Write the expected value out.",
      },
    ],
  },
  overrides: [
    {
      files: ["**/apps/*/src/components/**"],
      rules: { "max-lines": ["error", 200] },
    },
    {
      files: ["**/apps/*/src/routes/**"],
      rules: {
        "unicorn/filename-case": [
          "error",
          { case: "kebabCase", ignore: [addressValue] },
        ],
      },
    },
    {
      files: ["**/src/repositories/*.ts"],
      rules: { "max-lines": ["error", 1000] },
    },
    {
      files: ["**/src/{lib,shared}/timer.ts"],
      rules: off("promise/avoid-new"),
    },
    {
      files: ["**/src/{lib,shared}/{never-kept,signed-out}.ts"],
      rules: off("unicorn/no-document-cookie"),
    },
    {
      files: ["**/src/{lib,shared}/stop.ts"],
      rules: off("unicorn/no-process-exit"),
    },
    {
      files: ["**/src/{lib,shared}/root-head.ts"],
      rules: off("unicorn/text-encoding-identifier-case"),
    },
    {
      files: ["**/src/{main,router}.tsx"],
      rules: off("typescript/consistent-type-definitions"),
    },
    {
      files: ["**/metro.config.js"],
      rules: off(
        "import/no-commonjs",
        "import/unambiguous",
        "typescript/no-require-imports",
        "typescript/no-var-requires",
        "unicorn/prefer-module",
      ),
    },
    {
      files: ["**/*.{js,mjs,cjs}"],
      rules: off(
        "typescript/no-unsafe-assignment",
        "typescript/no-unsafe-call",
        "typescript/no-unsafe-member-access",
        "typescript/no-unsafe-argument",
        "typescript/no-unsafe-return",
        "typescript/strict-boolean-expressions",
        "typescript/no-misused-promises",
        "require-atomic-updates",
      ),
    },
    {
      files: [
        rootScripts,
        "**/.{claude,codex,gemini}/skills/**",
        "**/*.config.*",
      ],
      rules: off(
        "no-console",
        "node/no-sync",
        "node/no-process-env",
        "unicorn/no-process-exit",
        "no-await-in-loop",
        "max-lines",
        "import/no-default-export",
        "import/no-anonymous-default-export",
      ),
    },
    {
      files: ["**/*.{test,fixture}.ts", "**/e2e/**"],
      rules: off(
        "react-hooks/rules-of-hooks",
        "max-lines",
        "no-script-url",
        "vitest/no-conditional-in-test",
      ),
    },
    { files: ["**/*.astro"], rules: off("import/unambiguous") },
    {
      files: ["**/*.d.ts"],
      rules: off(
        "typescript/consistent-type-definitions",
        "import/unambiguous",
        "unicorn/require-module-specifiers",
      ),
    },
    { files: ["**/log.ts"], rules: off("no-console") },
    {
      files: [
        "**/src/lib/{env,server-env,settings-file}.ts",
        "**/src/{lib,shared}/{liff,web}-config.ts",
      ],
      rules: off("node/no-process-env"),
    },
    {
      files: ["**/src/{app,pages}/**"],
      rules: off("import/no-default-export", "react/only-export-components"),
    },
  ],
};
