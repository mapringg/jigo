# Every rule and check, judged

Part of [CLEAN-SLATE.md](CLEAN-SLATE.md). Measured on 27 December 2026 with Bun 1.5.0, on the five projects' remote main branches.

**What the words mean**

- **Protection:** stops harm to people or data. **Shape:** decides how our code looks. **Knowledge:** repeats official advice.
- **Merge:** the check stays, as one line of the layout file. **Replace:** something built in does it. **Drop:** it goes. **Later:** it waits for the web layout.
- **Found:** what the rule reported in the five projects' code of 2 and 3 December, just before they adopted jigo.

## 1. jigo's own lint rules (98)

28 merge, 8 are replaced, 55 are dropped, 7 come later. The 24 for Next.js are dropped, because every project moves to TanStack Start.

| Rule | Kind | Decision | Found | Evidence |
|---|---|---|--:|---|
| `no-chained-assertions` | Protection | Replace | 0 | Built-in `no-unsafe-type-assertion`; proven on its bad example |
| `no-comments` | Shape | Drop | 0 | The formatter cannot decide this, and 0 found |
| `no-cross-feature-imports` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-direct-ai` | Shape | Merge | 0 | Import list: only `repositories/` may call a service |
| `no-direct-console` | Shape | Replace | 0 | Built-in `no-console`, off only in `log.ts` |
| `no-direct-intl` | Shape | Merge | 16 | One line in the layout file |
| `no-direct-json` | Shape | Drop | 134 | The records and answers checks cover what matters |
| `no-direct-timers` | Shape | Merge | 0 | One line in the layout file |
| `no-expect-poll` | Knowledge | Drop | 0 | General test advice |
| `no-features-in-shared` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-import-meta-env` | Protection | Merge | 0 | One line in the layout file |
| `no-impure-tests` | Shape | Merge | 2 | API tests: no real clock, no mocked modules, no skipped tests; planted mistakes caught. MSW is refused, because it catches nothing on Bun |
| `no-joined-set-cookie` | Protection | Merge | 18 | One line in the layout file; planted mistake caught |
| `no-loosened-rules` | Protection | Replace | 0 | Other thread's check on weakened rules; the rules now sit in one file |
| `no-lowercase-test-names` | Shape | Drop | 98 | Naming taste |
| `no-process-env` | Protection | Replace | 0 | Built-in `no-process-env`, off only in `env.ts` |
| `no-return-types` | Shape | Drop | 0 | TypeScript infers or checks them; both are safe |
| `no-snapshots` | Shape | Replace | 0 | Built-in `vitest/no-restricted-matchers`; proven on its bad example |
| `no-stray-files` | Shape | Merge | 0 | The layout file; planted mistakes caught |
| `no-test-sleep` | Shape | Merge | 3 | One line for API tests; planted mistake caught |
| `no-test-timeout` | Knowledge | Drop | 0 | Bun stops a test after 5 seconds |
| `no-typeof` | Shape | Drop | 31 | 10 failures in CI, all style |
| `no-unawaited-navigation` | Knowledge | Drop | 0 | General test advice |
| `no-unstructured-docs` | Shape | Merge | 13 | Size limits only; heading rules go |
| `no-utc-day-slice` | Protection | Merge | 12 | One line in the layout file; planted mistake caught |
| `no-wait-for` | Knowledge | Drop | 0 | No component tests exist |
| `no-client-refresh` | Knowledge | Drop | 0 | TanStack Query's own practice |
| `no-custom-params` | Shape | Drop | 4 | A list of allowed words that nobody can guess |
| `no-detached-skeleton` | Shape | Drop | 31 | The loader fills the cache, so most skeletons go |
| `no-direct-fetch` | Protection | Merge | 0 | One line in the layout file; planted mistake caught |
| `no-direct-query` | Shape | Replace | 0 | Queries only in `data/` |
| `no-document-cookie` | Knowledge | Replace | 0 | Built-in `unicorn/no-document-cookie` |
| `no-external-store` | Knowledge | Drop | 0 | 0 found |
| `no-forward-ref` | Knowledge | Drop | 0 | React advice, 0 found |
| `no-multiple-reducers` | Shape | Drop | 0 | `useState` is allowed now |
| `no-non-suspense-query` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-plain-action-props` | Shape | Drop | 20 | Naming taste |
| `no-raw-primitives` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-route-data` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-search-params` | Shape | Drop | 0 | TanStack Router checks search values in the route |
| `no-set-cookie` | Protection | Drop | 0 | In the TanStack Start shape only the API sets cookies |
| `no-stored-liff-token` | Protection | Merge | 2 | Only `storage.browser.ts` may use browser storage, and nothing may store a token there; planted mistakes caught |
| `no-stray-query-options` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-url-search-params` | Shape | Drop | 0 | TanStack Router checks search values in the route |
| `no-use-effect` | Shape | Later | 0 | Belongs to the web layout, which follows in its own small change |
| `no-use-search` | Shape | Drop | 0 | Official Router practice |
| `no-use-state` | Shape | Drop | 0 | The reference uses `useState`, and small forms need it |
| `no-action-as-prop` | Knowledge | Drop | 16 | Next.js only |
| `no-alias-skeleton` | Shape | Drop | 0 | Next.js only |
| `no-async-pages` | Knowledge | Drop | 0 | Next.js only |
| `no-blocking-async-parents` | Knowledge | Drop | 5 | Next.js only |
| `no-client-server-import` | Protection | Drop | 0 | Next.js only; its build already stops a `server-only` import |
| `no-double-invalidation` | Knowledge | Drop | 0 | Next.js only |
| `no-error-boundary-package` | Knowledge | Drop | 0 | Next.js only |
| `no-explicit-prefetch-auto` | Knowledge | Drop | 0 | Next.js only |
| `no-gate-in-use-cache` | Knowledge | Drop | 0 | Next.js only |
| `no-inline-actions` | Protection | Drop | 0 | Next.js only |
| `no-legacy-next-config` | Knowledge | Drop | 0 | Next.js only |
| `no-literal-revalidate-path` | Knowledge | Drop | 7 | Next.js only |
| `no-null-fallback` | Knowledge | Drop | 12 | Next.js only |
| `no-page-read-imports` | Knowledge | Drop | 0 | Next.js only |
| `no-raw-suspense` | Shape | Drop | 0 | Next.js only |
| `no-route-headers` | Knowledge | Drop | 0 | Next.js only |
| `no-route-props-in-features` | Shape | Drop | 243 | Next.js only |
| `no-router-refresh` | Knowledge | Drop | 0 | Next.js only |
| `no-section-in-features` | Shape | Drop | 32 | Next.js only |
| `no-ssr-false-pages` | Knowledge | Drop | 0 | Next.js only |
| `no-swallowed-navigation` | Knowledge | Drop | 16 | Next.js only |
| `no-toast-in-actions` | Knowledge | Drop | 0 | Next.js only |
| `no-unmarked-promise-props` | Shape | Drop | 80 | Next.js only |
| `no-use-search-params` | Knowledge | Drop | 0 | Next.js only |
| `no-controlled-inputs` | Knowledge | Drop | 0 | Expo advice |
| `no-expo-params` | Shape | Drop | 0 | Expo advice |
| `no-flatlist` | Knowledge | Drop | 0 | Expo advice |
| `no-focus-effect` | Knowledge | Drop | 0 | Expo advice |
| `no-keyboard-listener` | Knowledge | Drop | 0 | Expo advice |
| `no-rn-safe-area-view` | Knowledge | Drop | 0 | Expo advice |
| `no-stylesheet` | Shape | Drop | 0 | Expo advice |
| `no-astro-env` | Protection | Drop | 0 | Astro checks its own settings with `astro:env` |
| `no-app-request` | Shape | Merge | 0 | API tests may not use `fetch` or `app.request("/api/...")` |
| `no-direct-db` | Protection | Merge | 0 | Import list: only `repositories/` may reach the database; planted mistakes caught |
| `no-hono-factory` | Shape | Merge | 0 | Import list of a route file |
| `no-implicit-status` | Shape | Merge | 0 | The answer goes through its schema |
| `no-loose-handlers` | Shape | Merge | 253 | A route file exports only its routes; planted mistake caught |
| `no-nested-paths` | Shape | Merge | 0 | One line in the layout file; planted mistake caught |
| `no-not-found` | Shape | Drop | 0 | Hono advice |
| `no-on-error` | Shape | Drop | 0 | Hono advice |
| `no-public-routes` | Protection | Merge | 1 | `app.ts` must call the sign-in check, which reads one list of open addresses, and other middleware may not hold such a list; planted mistakes caught |
| `no-raw-hono` | Shape | Merge | 0 | Import list of a route file |
| `no-raw-validator` | Protection | Merge | 137 | Input is read only through `defineHandler`; planted mistake caught |
| `no-stray-mounts` | Shape | Merge | 0 | One line in the layout file; planted mistake caught |
| `no-thin-services` | Shape | Merge | 1 | Two lines: one database call stays in the route, two need a service; planted mistakes caught |
| `no-unchecked-answers` | Protection | Merge | 0 | One line in the layout file; planted mistake caught |
| `no-unchecked-records` | Protection | Replace | 27 | The typed `defineTable` checks every row, and the check refuses a typed query or a claimed type |
| `no-unknown-methods` | Shape | Merge | 0 | One line in the layout file; planted mistake caught |
| `no-unlimited-bodies` | Protection | Merge | 0 | `app.ts` must call `limitBody`; planted mistake caught |
| `no-unvalidated-input` | Protection | Merge | 1 | One line in the layout file; planted mistake caught |
| `no-upstream-fetch` | Protection | Merge | 0 | Only `repositories/` may use the network; planted mistakes caught |

## 2. Lint rules from the `@shadcn/lint` package (6)

All six are dropped. They are about looks, they need an extra package, and none failed a CI run in the 384 failed logs I read.

| Rule | What we lose |
|---|---|
| `no-raw-colors`, `no-arbitrary-values`, `no-inline-styles` | An agent can use a colour or size that is not in the design |
| `no-restyle` | A screen can change the look of a shared part |
| `no-unknown-classes`, `require-static-classes` | A misspelled Tailwind class goes unnoticed |

## 3. Ratchet checks (9)

Ratchet is dropped. Only one check prevents real harm, and it does not need Ratchet.

| Check | Decision | Reason |
|---|---|---|
| `no-destructive-migrations` | Merge | The old version still runs while a database change is applied. One line of the layout file; planted mistake caught |
| `no-oversized-agent-docs` | Merge | A size limit in the layout file |
| `no-uncataloged-versions` | Drop | One version of each package is tidy, not protection |
| `no-stale-api-types` | Drop | The apps read the API's types from its source, so there is no build output to be stale |
| `no-untested-navigation` | Drop | Next.js only, and a reminder more than a check |
| `no-unverified-ui` | Drop | Asks for proof in a PR. The end-to-end tests are the proof |
| `no-unproven-parity` | Drop | Only for a rewrite. A rewrite now has to plan its own proof |
| `no-inline-deploy-jobs` | Drop | About how CI files look |
| `no-hosted-runners` | Drop | A wrong runner fails at once by itself |

## 4. Commands, tools and skills

| Part | Decision | Reason |
|---|---|---|
| `oxlint`, `oxfmt`, `tsrs` | Replace | Bun 1.5 has all three built in |
| `vitest` | Replace | `bun test` runs files that import `vitest`, without the package |
| `knip` | Keep | Bun cannot do it. I planted an unused file, export and package: Bun found none, knip found all three |
| `jscpd` | Drop | The owner's choice. It failed 10 CI runs, mostly for repeats of 5 to 11 lines. At adoption it led to 1,990 fewer lines in three projects |
| `jigo check`: stray files, file sizes, paths | Merge | One layout file |
| `jigo check`: weakened rules | Replace | Projects have no rules to weaken. The check refuses rule settings in a project |
| `jigo check`: Dockerfiles, Hono version, CI contract, guidance text | Drop | CI is one shared workflow. The Bun version is still checked everywhere |
| `jigo check`: evals of AI answers | Merge | App code may not import them, and a run starts only with `--spend`. Their layout is only in the guide |
| `jigo check`: tests | Merge | Every test file has a test, and none is skipped. Nobody checks for empty tests, early returns, or MCP tools and jobs without a test |
| `jigo check`: settings of the end-to-end tests | Merge | No retries, no saved results, no telemetry, no AI steps, and only the shared explorers. The other settings are free |
| Ratchet check on releases of jigo itself | Drop | Only the release workflow may publish. GitHub protects the version tags, but nothing stops a person who is signed in to npm |
| `jigo check`: each feature has a test and a verify page | Drop | A route file still needs its test beside it |
| `jigo pr` | Drop | Not protection and not about code. It caught 34 missing proofs, 6 missing Before/After, 7 AI attributions, 5 titles and 4 bodies |
| `create-jigo` | Drop | The monorepo is the template |
| `jigo rules` (writes settings into projects) | Drop | Projects have no settings |
| Secret scan in CI (gitleaks) | Keep | Protection. It is in the shared workflow |
| `testing/`: launcher, ports, areas, explorers | Keep | Four or five projects import them |
| `testing/`: evals | Keep, smaller | Two projects use the runner. Neither uses judge trials, calibration or held-out sets, so those are gone |
| `testing/`: parity, and its skill | Drop | No project uses it |
| Feature maps | Drop | Of 302 facts in six maps, 12 were nowhere else and 7 were wrong. Useful ones become comments in the test |
| Skill `capture` | Merge | Its useful lines are in `pr` |
| Skills `pr`, `verify`, `e2e` | Keep, shorter | One page each: only what an agent cannot learn from the code, a tool's help or an error |
| `web/navigation` | Keep for now | Next.js only. Four projects import it today |

## 5. What Bun's checks find in the five projects

| Project | Found | Repaired by `--fix` | Old folders | Noise | Real |
|---|--:|--:|--:|--:|--:|
| repo-a | 3,586 | 2,673 | 396 | 291 | 226 |
| repo-b | 7,566 | 6,167 | 456 | 648 | 295 |
| repo-c | 810 | 559 | 158 | 70 | 23 |
| repo-d | 2,206 | 1,620 | 337 | 65 | 184 |
| repo-e | 157 | 111 | 27 | 12 | 7 |
| **All** | **14,325** | **11,130** | **1,374** | **1,086** | **735** |

- **Old folders:** the file is not where the new layout wants it. One finding per file, so findings inside those files come after the move.
- **Noise:** 905 are from one TypeScript setting (`noPropertyAccessFromIndexSignature`), which is now off. The rest are normal in scripts and test helpers, and now have an exception.
- **Real** still includes matters of style that `--fix` cannot repair.

Worth a look first:

- `require-atomic-updates` (29): a value can change while the code waits.
- `no-unnecessary-condition` (167): a check that can never be true or false.
- `no-useless-assignment` (18): a value that nothing reads.
- `bun/no-unhandled-emitter-errors` (5, one per project): a program that fails to start crashes ours.
- `vitest/require-awaited-expect-poll` (2, repo-a): a check that nobody waits for, so it can never fail.
- `react/purity` and `react/refs` (6): a screen that can show different things for the same data.

### Per rule

| Rule | a | b | c | d | e | Verdict |
|---|--:|--:|--:|--:|--:|---|
| `eslint/curly` | 2698 | 4734 | 569 | 1629 | 111 | 9636 fixed, 105 real |
| `typescript/consistent-type-definitions` | 22 | 1437 |  | 13 |  | 1470 fixed, 2 real |
| `jigo/shape` | 396 | 456 | 158 | 337 | 27 | 1374 old folders |
| `typescript/TS4111` | 163 | 628 | 54 | 48 | 12 | 905 noise |
| `typescript/no-unnecessary-condition` | 27 | 116 | 4 | 20 |  | 167 real |
| `node/no-sync` | 76 | 24 |  | 9 |  | 12 real, 97 noise |
| `import/no-namespace` |  |  |  | 73 |  | 73 real |
| `typescript/prefer-nullish-coalescing` | 22 | 24 |  | 6 | 6 | 58 real |
| `eslint/no-console` | 26 | 3 |  | 4 |  | 33 noise |
| `eslint/require-atomic-updates` | 9 | 14 | 2 | 4 |  | 29 real |
| `eslint/prefer-destructuring` | 6 | 11 | 1 | 7 |  | 25 real |
| `node/no-process-env` | 17 | 2 |  | 2 |  | 2 real, 19 noise |
| `typescript/prefer-optional-chain` | 2 | 6 |  | 12 |  | 7 fixed, 13 real |
| `eslint/no-useless-assignment` | 2 | 13 |  | 3 |  | 18 real |
| `react-hooks/rules-of-hooks` |  |  | 16 | 2 |  | 18 noise |
| `typescript/strict-boolean-expressions` |  | 17 |  |  |  | 17 real |
| `typescript/unbound-method` | 6 |  |  | 9 |  | 15 real |
| `eslint/new-cap` | 8 | 6 |  |  |  | 14 real |
| `typescript/no-unsafe-type-assertion` | 1 | 12 |  |  |  | 13 real |
| `eslint/no-bitwise` |  | 12 |  |  |  | 12 real |
| `unicorn/no-array-callback-reference` | 9 | 1 |  | 1 |  | 11 real |
| `typescript/no-unnecessary-type-parameters` | 3 | 5 |  | 3 |  | 11 real |
| `bun/no-array-just-to-count` | 3 | 7 |  | 1 |  | 11 real |
| `eslint/no-await-in-loop` | 10 |  |  |  |  | 10 noise |
| `import/no-extraneous-dependencies` | 7 | 1 |  | 1 |  | 6 real, 3 noise |
| `typescript/prefer-string-starts-ends-with` | 3 | 6 |  |  |  | 8 fixed, 1 real |
| `typescript/no-unsafe-member-access` | 8 |  |  |  |  | 8 real |
| `typescript/no-unsafe-call` | 7 |  |  |  |  | 7 real |
| `typescript/use-unknown-in-catch-callback-variable` | 1 | 3 |  | 3 |  | 7 real |
| `typescript/no-unsafe-assignment` | 5 | 1 |  |  |  | 6 real |
| `react/function-component-definition` | 1 | 2 |  | 3 |  | 6 real |
| `import/unambiguous` | 1 |  | 1 | 4 |  | 6 real |
| `unicorn/number-literal-case` |  | 4 |  | 2 |  | 6 fixed |
| `bun/no-unhandled-emitter-errors` | 1 | 1 | 1 | 1 | 1 | 5 real |
| `react/purity` | 4 |  |  | 1 |  | 5 real |
| `typescript/require-array-sort-compare` | 2 | 3 |  |  |  | 5 real |
| `import/no-commonjs` | 3 |  | 2 |  |  | 5 real |
| `bun/no-negative-repeat-count` | 2 |  | 2 |  |  | 4 real |
| `typescript/TS2584` | 4 |  |  |  |  | 4 real |
| `unicorn/prefer-global-this` | 4 |  |  |  |  | 4 real |
| `next/no-img-element` | 2 |  |  | 2 |  | 4 real |
| `typescript/no-base-to-string` | 1 | 3 |  |  |  | 4 real |
| `typescript/TS2304` | 3 |  |  |  |  | 3 real |
| `typescript/consistent-indexed-object-style` | 1 | 1 |  | 1 |  | 3 real |
| `typescript/no-unsafe-unary-minus` |  |  |  | 3 |  | 3 real |
| `vitest/no-conditional-expect` | 2 |  |  |  |  | 2 real |
| `vitest/require-awaited-expect-poll` | 2 |  |  |  |  | 2 real |
| `typescript/no-unsafe-return` | 2 |  |  |  |  | 2 real |
| `unicorn/no-document-cookie` | 1 | 1 |  |  |  | 2 real |
| `unicorn/prefer-string-raw` | 1 | 1 |  |  |  | 2 fixed |
| `typescript/restrict-template-expressions` | 2 |  |  |  |  | 2 real |
| `unicorn/no-invalid-fetch-options` | 1 | 1 |  |  |  | 2 real |
| `react/no-danger` |  | 1 |  | 1 |  | 2 real |
| `typescript/TS6133` |  | 2 |  |  |  | 2 real |
| `import/no-default-export` |  | 1 |  | 1 |  | 1 real, 1 noise |
| `typescript/no-unsafe-argument` | 1 |  |  |  |  | 1 real |
| `typescript/TS18046` | 1 |  |  |  |  | 1 real |
| `react/exhaustive-effect-dependencies` | 1 |  |  |  |  | 1 real |
| `jsx-a11y/prefer-tag-over-role` | 1 |  |  |  |  | 1 real |
| `typescript/prefer-regexp-exec` | 1 |  |  |  |  | 1 fixed |
| `typescript/switch-exhaustiveness-check` | 1 |  |  |  |  | 1 real |
| `typescript/no-unnecessary-type-conversion` | 1 |  |  |  |  | 1 real |
| `typescript/no-require-imports` | 1 |  |  |  |  | 1 real |
| `typescript/no-var-requires` | 1 |  |  |  |  | 1 real |
| `unicorn/consistent-function-scoping` |  | 1 |  |  |  | 1 real |
| `typescript/method-signature-style` |  | 1 |  |  |  | 1 real |
| `unicorn/prefer-code-point` |  | 1 |  |  |  | 1 real |
| `react/refs` |  | 1 |  |  |  | 1 real |
| `jsx-a11y/media-has-caption` |  | 1 |  |  |  | 1 real |
| `typescript/no-misused-promises` |  | 1 |  |  |  | 1 real |
