/** Everything Bun can check is an error. Each line below is an exception, with its reason. */
const off = (...rules: string[]) =>
  Object.fromEntries(rules.map((rule) => [rule, "off"]));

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
    "nextjs",
    "vitest",
  ],
  jsPlugins: ["./src/shape.ts"],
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

    // Rules that Bun has but keeps out of its categories.
    "bun/no-array-just-to-count": "error",
    "bun/no-negative-repeat-count": "error",
    "bun/no-unhandled-emitter-errors": "error",
    "bun/prefer-timeout-signal": "error",
    "import/no-extraneous-dependencies": "error",
    "require-atomic-updates": "error",

    // Two rules contradict each other, and one of them has to lose.
    // Loses to unicorn/prefer-ternary.
    ...off("no-ternary"),
    // Loses to typescript/no-floating-promises, which asks for void.
    ...off("no-void"),
    // Loses to typescript/promise-function-async.
    ...off("require-await", "typescript/require-await"),
    // Loses to import/no-default-export.
    ...off("import/no-named-export", "import/prefer-default-export"),
    // Loses to unicorn/prefer-top-level-await.
    ...off("node/no-top-level-await"),
    // Loses to typescript/consistent-return.
    ...off("unicorn/no-useless-undefined"),
    // Loses to typescript/no-non-null-assertion.
    ...off("typescript/non-nullable-type-assertion-style"),
    // Loses to vitest/prefer-importing-vitest-globals.
    ...off("vitest/no-importing-vitest-globals"),
    // Loses to vitest/prefer-strict-boolean-matchers.
    ...off("vitest/prefer-to-be-truthy", "vitest/prefer-to-be-falsy"),
    // Loses to vitest/prefer-called-once.
    ...off("vitest/prefer-called-times"),
    // The formatter sorts imports.
    ...off("sort-imports"),

    // They ban normal modern code.
    ...off(
      "oxc/no-async-await",
      "oxc/no-optional-chaining",
      "oxc/no-rest-spread-properties",
      "oxc/no-map-spread",
    ),
    ...off(
      "no-undefined",
      "unicorn/no-null",
      "no-magic-numbers",
      "id-length",
      "sort-keys",
      "no-underscore-dangle",
    ),
    ...off(
      "import/no-nodejs-modules",
      "import/group-exports",
      "import/exports-last",
      "import/no-relative-parent-imports",
    ),
    // The layout says what a file may import.
    ...off("import/max-dependencies", "unicorn/max-nested-calls"),
    // Request and React's types are not readonly.
    ...off("typescript/prefer-readonly-parameter-types"),
    // Inferred types are as strict.
    ...off(
      "typescript/explicit-function-return-type",
      "typescript/explicit-module-boundary-types",
    ),
    ...off(
      "react/forbid-component-props",
      "react/jsx-max-depth",
      "react/jsx-props-no-spreading",
      "react/react-in-jsx-scope",
    ),
    ...off(
      "vitest/require-hook",
      "vitest/require-test-timeout",
      "vitest/require-top-level-describe",
    ),

    // The harmful half is in typescript/no-misused-promises.
    ...off("typescript/strict-void-return"),

    // The formatter adds lines and braces, so they would limit formatting. Complexity limits a function instead.
    ...off("max-lines-per-function", "max-statements"),
    "max-lines": ["error", 500],

    // They misread our libraries.
    // TanStack Start writes <head> itself.
    ...off("nextjs/no-head-element"),
    // They take .catch() of zod for a promise's.
    ...off(
      "promise/prefer-await-to-then",
      "promise/valid-params",
      "unicorn/prefer-top-level-await",
    ),
    // Hono's next().
    ...off("node/callback-return"),
    // The type check already covers them.
    ...off(
      "import/namespace",
      "import/default",
      "import/no-named-as-default-member",
      "no-undef",
    ),
    // It does not know test.extend and test.each.
    ...off("vitest/no-standalone-expect"),
    // Notes about React's compiler, not faults.
    ...off("react/incompatible-library", "react/todo"),

    // One form where the default allows two, or a list our code needs.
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
            name: "Redirect",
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
    // One resource's SQL stays together.
    {
      files: ["**/src/repositories/*.ts"],
      rules: { "max-lines": ["error", 1000] },
    },
    // TanStack Router asks for an interface.
    {
      files: ["**/src/{main,router}.tsx"],
      rules: off("typescript/consistent-type-definitions"),
    },
    // Metro reads only CommonJS.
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
    // These files have no types.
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
    // Scripts and settings are tools, not app code.
    {
      files: [
        "scripts/**",
        "**/.{claude,codex,gemini}/skills/**",
        "**/*.config.*",
      ],
      rules: off(
        "no-console",
        "node/no-sync",
        "node/no-process-env",
        "node/no-process-exit",
        "no-await-in-loop",
        "max-lines",
        "import/no-default-export",
        "import/no-anonymous-default-export",
      ),
    },
    // Playwright's use() is not a React hook; tests send bad links; callbacks inside tests branch.
    {
      files: ["**/*.{test,fixture}.ts", "**/e2e/**"],
      rules: off(
        "react-hooks/rules-of-hooks",
        "max-lines",
        "no-script-url",
        "vitest/no-conditional-in-test",
      ),
    },
    // Only an interface extends another package's type.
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
      files: ["**/src/env.ts", "**/src/lib/env.ts"],
      rules: off("node/no-process-env"),
    },
    // The framework reads them.
    {
      files: ["**/src/{app,pages}/**"],
      rules: off("import/no-default-export", "react/only-export-components"),
    },
  ],
};
