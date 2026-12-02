# Rules that stay off

jigo turns on every built-in rule outside `nursery`. These stay off, each for the reason given.

## Plugins

- `nursery`: rules still in development that can change or misfire between releases.
- `jest`: jigo tests use Vitest, and the `vitest` plugin covers the same rules.
- `jsdoc`: `jigo/no-comments` forbids the comments it checks.
- `react-perf`: React Compiler memoises props, so inline objects and functions cost nothing.
- `vue`: jigo apps do not use Vue.

## typescript layer

- `eslint/curly`: jigo writes one-line guards like `if (!user) return null;`; oxfmt keeps them readable.
- `eslint/func-style`: Contradicts `react/function-component-definition`, which wants function declarations.
- `eslint/id-length`: Short names like `t`, `i` and the `(a, b)` of a sort callback are idiomatic.
- `eslint/no-console`: `jigo/no-direct-console` bans console everywhere except `src/lib/log.ts`, which must use it.
- `eslint/no-magic-numbers`: Status codes, sizes and indexes would each need a named constant that says nothing more.
- `eslint/no-ternary`: Contradicts `unicorn/prefer-ternary`.
- `eslint/no-undefined`: Comparing with and passing `undefined` is idiomatic.
- `eslint/no-underscore-dangle`: Libraries expose names like zod's `_default` that code has to read.
- `eslint/no-void`: `typescript/no-floating-promises` asks for `void` to mark a promise that is left on purpose.
- `eslint/require-await`: Contradicts `typescript/promise-function-async`, which wants every promise-returning function async.
- `eslint/sort-imports`: oxfmt sorts imports in its own order.
- `eslint/sort-keys`: Key order carries meaning in schemas, routes and UI copy.
- `import/exports-last`: Exports sit next to the code they belong to.
- `import/group-exports`: jigo exports each declaration inline rather than in one export list.
- `import/namespace`: Misreads TypeScript re-exports; the type checker already reports missing members.
- `import/no-named-export`: Contradicts `import/no-default-export`.
- `import/no-nodejs-modules`: API servers, tests and tools run on Node.
- `import/prefer-default-export`: Contradicts `import/no-default-export`.
- `node/callback-return`: Misreads Hono's `await next()` in middleware.
- `node/no-process-env`: `jigo/no-process-env` bans it everywhere except the env module, which must read it.
- `node/no-top-level-await`: Contradicts `unicorn/prefer-top-level-await`.
- `oxc/no-async-await`: Bans a language feature that the es2024 target supports.
- `oxc/no-optional-chaining`: Bans a language feature that the es2024 target supports.
- `oxc/no-rest-spread-properties`: Bans a language feature that the es2024 target supports.
- `promise/prefer-await-to-then`: Mistakes zod's `.catch(value)` for `Promise.catch`.
- `promise/valid-params`: Mistakes zod's `.catch(value)` for `Promise.catch`.
- `typescript/consistent-type-definitions`: Module augmentation, such as React's `CSSProperties` or a router's `Register`, needs `interface`.
- `typescript/explicit-function-return-type`: Contradicts `jigo/no-return-types`.
- `typescript/explicit-module-boundary-types`: Contradicts `jigo/no-return-types`.
- `typescript/no-unnecessary-type-parameters`: Reports a generic that only shapes an inferred return type, which `jigo/no-return-types` requires.
- `typescript/no-unsafe-class-instance-assignment`: Reports Hono apps whose route generics grow as routes chain, which is how Hono types routes.
- `typescript/non-nullable-type-assertion-style`: Contradicts `typescript/no-non-null-assertion`.
- `typescript/prefer-readonly-parameter-types`: Library types such as `Request` and React events cannot be made readonly.
- `typescript/require-await`: Contradicts `typescript/promise-function-async`.
- `unicorn/max-nested-calls`: zod schemas and test matchers nest calls by design.
- `unicorn/no-document-cookie`: `jigo/no-document-cookie` allows it in the cookie helper, which must use it.
- `unicorn/no-null`: React components and DOM APIs return `null`.
- `unicorn/number-literal-case`: oxfmt prints hex digits in lowercase.
- `unicorn/prefer-top-level-await`: it reads zod's `.catch()` fallback in every params schema as a promise chain.
- `vitest/no-importing-vitest-globals`: Contradicts `vitest/prefer-importing-vitest-globals`.
- `vitest/prefer-called-times`: Contradicts `vitest/prefer-called-once`.
- `vitest/prefer-describe-function-title`: Reports a `describe` titled after an imported value that is not a function.
- `vitest/prefer-to-be-falsy`: Contradicts `vitest/prefer-strict-boolean-matchers`.
- `vitest/prefer-to-be-truthy`: Contradicts `vitest/prefer-strict-boolean-matchers`.
- `vitest/require-hook`: Contradicts `vitest/no-hooks`.
- `vitest/require-test-timeout`: Contradicts `jigo/no-test-timeout`; make the test fast instead.
- `vitest/require-top-level-describe`: jigo writes flat `test()` files.
- `typescript/method-signature-style`: Method signatures keep parameters bivariant, which typed lists of handlers with different inputs need.
- `oxc/no-map-spread`: Its fix mutates objects in place, and jigo code treats data as immutable.
- `unicorn/no-useless-undefined`: Its fix turns `return undefined` into a bare `return`, which `typescript/consistent-return` rejects.

## web layer

- `react/forbid-component-props`: shadcn components take `className` for layout, which `shadcn/no-restyle` allows.
- `react/incompatible-library`: Reports third-party hooks such as TanStack Virtual that apps have no alternative to.
- `react/jsx-max-depth`: Nesting follows the layout; splitting components to cut depth adds files without meaning.
- `react/jsx-props-no-spreading`: shadcn components in `components/ui` spread their props onto the primitive.
- `react/react-in-jsx-scope`: The `react-jsx` transform imports React itself.

## shadcn

- `shadcn/no-restyle` allows `layout` classes, such as margin and flex placement, on components.
  Spacing around a component is the second fix the adopt-jigo design system section gives.
- `shadcn/no-restyle` and `shadcn/require-static-classes` are off in `components/ui`,
  the files that define the components and their variants.

## Scoped exceptions

These turn a rule off only for the files that cannot follow it.

- `eslint/no-script-url` in tests, which assert that `javascript:` URLs are rejected.
- `import/unambiguous` in Astro files, CommonJS configs and `.d.ts` files, which have no ES module syntax.
- `import/no-default-export` in Next and Astro routes, the API server entry and configs; the frameworks import a default.
- `unicorn/prefer-string-raw` in Next proxy and middleware, whose `matcher` must be a plain string literal.
- `import/max-dependencies` in the API app, Next layouts, pages and templates, and Astro pages, which compose features.
- `import/no-commonjs`, `typescript/no-require-imports` and `typescript/no-var-requires` in CommonJS configs and scripts.
- `unicorn/prefer-module` and `import/no-anonymous-default-export` in JavaScript configs, which tools load as is.
- `typescript/no-unsafe-*` in JavaScript configs, scripts and skills, which have no types.
- `unicorn/require-module-specifiers` and `typescript/consistent-indexed-object-style` in `.d.ts` files.
- `unicorn/no-abusive-eslint-disable` in the generated `worker-configuration.d.ts`.
- Type-aware `typescript/*` rules, `node/no-sync`, `eslint/no-await-in-loop` and `jigo/no-typeof` in scripts and skills, which are plain JavaScript tools.
- `nextjs/no-img-element` outside the Next app, and in the web app's image and icon components that wrap `<img>`.
- `jsx-a11y/prefer-tag-over-role` in the web app's navigation link, which sets a role on a framework link.
- `react/no-danger` in Next layouts, which inline the theme script.
- `react/function-component-definition`, `react/no-multi-comp` and `react/display-name` in non-JSX files.
- `react/rules-of-hooks` and `react/exhaustive-deps` in API code, where `use*` names are Hono middleware, not hooks.
- `eslint/max-lines-per-function` in the API's `src/app.ts`, which registers every route.
- `unicorn/prefer-add-event-listener` in the API, whose `onError` and `notFound` are Hono hooks, not DOM events.
- `eslint/no-bitwise` and `unicorn/prefer-code-point` in `src/lib/hash.ts` and `src/lib/random.ts`, where hashes and seeded random numbers need bit operations on UTF-16 units.
