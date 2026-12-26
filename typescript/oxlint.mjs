const IMPORTS = [
  {
    regex: "^\\.{1,2}(/|$)",
    message: "Import through the #/ alias from package.json imports.",
  },
  {
    regex: "^@/",
    message:
      "Import through the #/ alias from package.json imports; @/ tsconfig paths break when another package type checks this file.",
  },
];

export default {
  offPlugins: {
    nursery: "Rules still in development can change or misfire between releases.",
    jest: "Tests use Vitest, and the vitest plugin covers the same rules.",
    jsdoc: "jigo/no-comments forbids the comments it checks.",
    "react-perf": "React Compiler memoises props, so inline objects and functions cost nothing.",
    vue: "Vue stays opt-in until jigo ships a Vue layer.",
  },
  $schema: "../node_modules/oxlint/configuration_schema.json",
  plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "node", "vitest"],
  jsPlugins: ["./plugin/index.mjs"],
  categories: {
    correctness: "error",
    suspicious: "error",
    perf: "error",
    style: "error",
    restriction: "error",
    pedantic: "error",
  },
  options: {
    typeAware: true,
    typeCheck: true,
  },
  env: {
    builtin: true,
    es2024: true,
  },
  rules: {
    "jigo/no-utc-day-slice": "error",
    "jigo/no-joined-set-cookie": "error",
    "jigo/no-unawaited-navigation": "error",
    "jigo/no-chained-assertions": "error",
    "jigo/no-comments": "error",
    "jigo/no-cross-feature-imports": "error",
    "jigo/no-impure-tests": "error",
    "jigo/no-loosened-rules": "error",
    "jigo/no-lowercase-test-names": "error",
    "jigo/no-return-types": "error",
    "jigo/no-snapshots": "error",
    "jigo/no-stray-files": "error",
    "jigo/no-test-sleep": "error",
    "jigo/no-typeof": "error",
    "jigo/no-unstructured-docs": "error",
    "jigo/no-direct-ai": "error",
    "jigo/no-process-env": "error",
    "jigo/no-import-meta-env": "error",
    "jigo/no-direct-console": "error",
    "jigo/no-direct-json": "error",
    "jigo/no-direct-intl": "error",
    "jigo/no-direct-timers": "error",
    "jigo/no-features-in-shared": "error",
    "jigo/no-expect-poll": "error",
    "jigo/no-test-timeout": "error",
    "jigo/no-wait-for": "error",
    "no-restricted-imports": [
      "error",
      {
        patterns: IMPORTS,
      },
    ],
    "unicorn/filename-case": [
      "error",
      {
        case: "kebabCase",
        ignore: ["^_layout\\.", "^__root\\.", "^\\+", "^\\[", "^\\$", "\\.d\\.ts$"],
      },
    ],
    "typescript/switch-exhaustiveness-check": [
      "error",
      {
        considerDefaultExhaustiveForUnions: false,
        requireDefaultForNonUnion: true,
      },
    ],
    "vitest/consistent-test-it": [
      "error",
      {
        fn: "test",
        withinDescribe: "test",
      },
    ],
    "eslint/no-duplicate-imports": [
      "error",
      {
        allowSeparateTypeImports: true,
      },
    ],
    "eslint/new-cap": [
      "error",
      {
        capIsNew: false,
      },
    ],
    "eslint/class-methods-use-this": [
      "error",
      {
        enforceForClassFields: false,
      },
    ],
    "vitest/valid-title": [
      "error",
      {
        allowArguments: true,
      },
    ],
    "eslint/prefer-destructuring": [
      "error",
      {
        VariableDeclarator: {
          array: false,
          object: true,
        },
        AssignmentExpression: {
          array: false,
          object: false,
        },
      },
    ],
    "node/no-sync": [
      "error",
      {
        ignores: ["flushSync"],
      },
    ],
    "eslint/one-var": ["error", "never"],
    "import/no-unassigned-import": [
      "error",
      {
        allow: ["**/*.css", "server-only", "client-only"],
      },
    ],
    "import/no-namespace": [
      "error",
      {
        ignore: ["zod", "zod/mini"],
      },
    ],
    "vitest/no-standalone-expect": [
      "error",
      {
        additionalTestBlockFunctions: [
          "test",
          "it",
          "test.each",
          "it.each",
          "test.for",
          "it.for",
          "test.prop",
          "it.prop",
        ],
      },
    ],
    "typescript/no-confusing-void-expression": [
      "error",
      {
        ignoreArrowShorthand: true,
      },
    ],
  },
  off: {
    "unicorn/no-useless-undefined":
      "Its fix turns `return undefined` into a bare `return`, which `typescript/consistent-return` rejects.",
    "eslint/curly": "jigo writes one-line guards like `if (!user) return null;`; oxfmt keeps them readable.",
    "eslint/func-style": "Contradicts `react/function-component-definition`, which wants function declarations.",
    "eslint/id-length": "Short names like `t`, `i` and the `(a, b)` of a sort callback are idiomatic.",
    "eslint/no-console": "`jigo/no-direct-console` bans console everywhere except `src/lib/log.ts`, which must use it.",
    "eslint/no-magic-numbers":
      "Status codes, sizes and indexes would each need a named constant that says nothing more.",
    "eslint/no-ternary": "Contradicts `unicorn/prefer-ternary`.",
    "eslint/no-undefined": "Comparing with and passing `undefined` is idiomatic.",
    "eslint/no-underscore-dangle": "Libraries expose names like zod's `_default` that code has to read.",
    "eslint/no-void": "`typescript/no-floating-promises` asks for `void` to mark a promise that is left on purpose.",
    "eslint/require-await":
      "Contradicts `typescript/promise-function-async`, which wants every promise-returning function async.",
    "eslint/sort-imports": "oxfmt sorts imports in its own order.",
    "eslint/sort-keys": "Key order carries meaning in schemas, routes and UI copy.",
    "import/exports-last": "Exports sit next to the code they belong to.",
    "import/group-exports": "jigo exports each declaration inline rather than in one export list.",
    "import/namespace": "Misreads TypeScript re-exports; the type checker already reports missing members.",
    "import/no-named-export": "Contradicts `import/no-default-export`.",
    "import/no-nodejs-modules": "API servers, tests and tools run on Node.",
    "import/prefer-default-export": "Contradicts `import/no-default-export`.",
    "node/callback-return": "Misreads Hono's `await next()` in middleware.",
    "node/no-process-env": "`jigo/no-process-env` bans it everywhere except the env module, which must read it.",
    "node/no-top-level-await": "Contradicts `unicorn/prefer-top-level-await`.",
    "oxc/no-async-await": "Bans a language feature that the es2024 target supports.",
    "oxc/no-optional-chaining": "Bans a language feature that the es2024 target supports.",
    "oxc/no-rest-spread-properties": "Bans a language feature that the es2024 target supports.",
    "promise/prefer-await-to-then": "Mistakes zod's `.catch(value)` for `Promise.catch`.",
    "promise/valid-params": "Mistakes zod's `.catch(value)` for `Promise.catch`.",
    "typescript/consistent-type-definitions":
      "Module augmentation, such as React's `CSSProperties` or a router's `Register`, needs `interface`.",
    "typescript/explicit-function-return-type": "Contradicts `jigo/no-return-types`.",
    "typescript/explicit-module-boundary-types": "Contradicts `jigo/no-return-types`.",
    "typescript/no-unsafe-class-instance-assignment":
      "Reports Hono apps whose route generics grow as routes chain, which is how Hono types routes.",
    "typescript/non-nullable-type-assertion-style": "Contradicts `typescript/no-non-null-assertion`.",
    "typescript/prefer-readonly-parameter-types":
      "Library types such as `Request` and React events cannot be made readonly.",
    "typescript/require-await": "Contradicts `typescript/promise-function-async`.",
    "unicorn/max-nested-calls": "zod schemas and test matchers nest calls by design.",
    "unicorn/no-document-cookie": "`jigo/no-document-cookie` allows it in the cookie helper, which must use it.",
    "unicorn/no-null": "React components and DOM APIs return `null`.",
    "unicorn/number-literal-case": "oxfmt prints hex digits in lowercase.",
    "unicorn/prefer-top-level-await": "it reads zod's `.catch()` fallback in every params schema as a promise chain.",
    "vitest/no-importing-vitest-globals": "Contradicts `vitest/prefer-importing-vitest-globals`.",
    "vitest/prefer-called-times": "Contradicts `vitest/prefer-called-once`.",
    "vitest/prefer-to-be-falsy": "Contradicts `vitest/prefer-strict-boolean-matchers`.",
    "vitest/prefer-to-be-truthy": "Contradicts `vitest/prefer-strict-boolean-matchers`.",
    "vitest/require-hook": "Contradicts `vitest/no-hooks`.",
    "vitest/require-test-timeout": "Contradicts `jigo/no-test-timeout`; make the test fast instead.",
    "vitest/require-top-level-describe": "jigo writes flat `test()` files.",
    "typescript/no-unnecessary-type-parameters":
      "Reports a generic that only shapes an inferred return type, which `jigo/no-return-types` requires.",
    "vitest/prefer-describe-function-title":
      "Reports a `describe` titled after an imported value that is not a function.",
    "typescript/method-signature-style":
      "Method signatures keep parameters bivariant, which typed lists of handlers with different inputs need.",
    "oxc/no-map-spread": "Its fix mutates objects in place, and jigo code treats data as immutable.",
  },
  overrides: [
    {
      why: "Vue single-file components may hold only a template and export their component by default.",
      files: ["**/*.vue"],
      rules: { "import/unambiguous": "off", "import/no-default-export": "off" },
    },
    {
      why: "Tests assert that javascript: URLs are rejected and replace waiting helpers with real events.",
      files: ["**/*.test.ts", "**/*.test.tsx", "**/*.test-utils.ts", "**/*.fixture.ts"],
      rules: {
        "vitest/no-restricted-vi-methods": [
          "error",
          {
            waitFor: "Await the real event.",
            waitUntil: "Await the real event.",
            setConfig: "Make the test fast instead of raising its timeout.",
          },
        ],
        "eslint/no-script-url": "off",
      },
    },
    {
      why: "An API test proves routes and MCP tools through the endpoint, so it may not reach the code behind them.",
      files: ["**/src/features/*/{routes,tools}.test.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              ...IMPORTS,
              {
                group: ["#/features/*/{routes,tools,service,db}{,.*}", "!#/features/*/*.{fixture,test-utils}{,.*}"],
                allowTypeImports: true,
                message:
                  "Call the route or MCP tool through the app; code that sets up data or runs a background job goes in a *.fixture.ts or *.test-utils.ts (for another area's service, src/app.fixture.ts).",
              },
            ],
          },
        ],
      },
    },
    {
      why: "Astro files, CommonJS configs and declaration files have no ES module syntax.",
      files: [
        "**/*.astro",
        "**/*.config.js",
        "**/*.config.cjs",
        "**/*.config.mjs",
        "**/*.d.ts",
        "scripts/**/*.cjs",
        "**/.claude/skills/**/*.cjs",
        "**/.codex/skills/**/*.cjs",
        "**/.gemini/skills/**/*.cjs",
      ],
      rules: {
        "import/unambiguous": "off",
      },
    },
    {
      why: "Framework routes, the API server entry and configs export the default their tool imports.",
      files: ["**/src/app/**", "**/src/pages/**", "**/apps/api/src/server.ts", "**/*.config.*"],
      rules: {
        "import/no-default-export": "off",
      },
    },
    {
      why: "The proxy and middleware matcher must be a plain string literal.",
      files: ["**/src/proxy.ts", "**/src/middleware.ts"],
      rules: {
        "unicorn/prefer-string-raw": "off",
      },
    },
    {
      why: "The API app and route files compose every feature they render.",
      files: [
        "**/src/app.ts",
        "**/src/app/**/layout.tsx",
        "**/src/app/**/page.tsx",
        "**/src/app/**/template.tsx",
        "**/src/pages/**/*.astro",
      ],
      rules: {
        "import/max-dependencies": "off",
      },
    },
    {
      why: "CommonJS configs and scripts load modules with require.",
      files: [
        "**/*.config.js",
        "**/*.config.cjs",
        "**/*.config.mjs",
        "scripts/**/*.cjs",
        "**/.claude/skills/**/*.cjs",
        "**/.codex/skills/**/*.cjs",
        "**/.gemini/skills/**/*.cjs",
      ],
      rules: {
        "import/no-commonjs": "off",
        "typescript/no-require-imports": "off",
        "typescript/no-var-requires": "off",
      },
    },
    {
      why: "JavaScript configs are loaded by their tools as is.",
      files: ["**/*.config.js", "**/*.config.cjs", "**/*.config.mjs"],
      rules: {
        "unicorn/prefer-module": "off",
        "import/no-anonymous-default-export": "off",
      },
    },
    {
      why: "JavaScript configs, scripts and skills have no types.",
      files: [
        "**/*.config.js",
        "**/*.config.cjs",
        "**/*.config.mjs",
        "scripts/**",
        "**/.claude/skills/**",
        "**/.codex/skills/**",
        "**/.gemini/skills/**",
      ],
      rules: {
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
      },
    },
    {
      why: "Declaration files describe modules without specifiers and with index signatures.",
      files: ["**/*.d.ts"],
      rules: {
        "unicorn/require-module-specifiers": "off",
        "typescript/consistent-indexed-object-style": "off",
      },
    },
    {
      why: "The generated worker configuration carries its own disable comment.",
      files: ["**/worker-configuration.d.ts"],
      rules: {
        "unicorn/no-abusive-eslint-disable": "off",
      },
    },
    {
      why: "Scripts and skills are plain JavaScript tools.",
      files: ["scripts/**", "**/.claude/skills/**", "**/.codex/skills/**", "**/.gemini/skills/**"],
      rules: {
        "typescript/await-thenable": "off",
        "typescript/consistent-type-exports": "off",
        "typescript/dot-notation": "off",
        "typescript/no-array-delete": "off",
        "typescript/no-base-to-string": "off",
        "typescript/no-deprecated": "off",
        "typescript/no-duplicate-type-constituents": "off",
        "typescript/no-floating-promises": "off",
        "typescript/no-for-in-array": "off",
        "typescript/no-generated-empty-object-type": "off",
        "typescript/no-implied-eval": "off",
        "typescript/no-meaningless-void-operator": "off",
        "typescript/no-misused-promises": "off",
        "typescript/no-misused-spread": "off",
        "typescript/no-mixed-enums": "off",
        "typescript/no-redundant-type-constituents": "off",
        "typescript/no-unnecessary-boolean-literal-compare": "off",
        "typescript/no-unnecessary-qualifier": "off",
        "typescript/no-unnecessary-template-expression": "off",
        "typescript/no-unnecessary-type-arguments": "off",
        "typescript/no-unnecessary-type-assertion": "off",
        "typescript/no-unnecessary-type-conversion": "off",
        "typescript/no-unsafe-enum-assignment": "off",
        "typescript/no-unsafe-enum-comparison": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/no-unsafe-unary-minus": "off",
        "typescript/no-useless-default-assignment": "off",
        "typescript/only-throw-error": "off",
        "typescript/prefer-find": "off",
        "typescript/prefer-includes": "off",
        "typescript/prefer-nullish-coalescing": "off",
        "typescript/prefer-promise-reject-errors": "off",
        "typescript/prefer-readonly": "off",
        "typescript/prefer-reduce-type-parameter": "off",
        "typescript/prefer-regexp-exec": "off",
        "typescript/prefer-return-this-type": "off",
        "typescript/prefer-string-starts-ends-with": "off",
        "typescript/related-getter-setter-pairs": "off",
        "typescript/require-array-sort-compare": "off",
        "typescript/restrict-plus-operands": "off",
        "typescript/restrict-template-expressions": "off",
        "typescript/return-await": "off",
        "typescript/strict-boolean-expressions": "off",
        "typescript/strict-void-return": "off",
        "typescript/switch-exhaustiveness-check": "off",
        "typescript/unbound-method": "off",
        "typescript/use-unknown-in-catch-callback-variable": "off",
        "node/no-sync": "off",
        "eslint/no-await-in-loop": "off",
        "jigo/no-typeof": "off",
      },
    },
    {
      why: "Hashes and seeded random numbers need bit operations on UTF-16 units.",
      files: ["**/src/lib/hash.ts", "**/src/lib/random.ts"],
      rules: {
        "eslint/no-bitwise": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
  ],
};
