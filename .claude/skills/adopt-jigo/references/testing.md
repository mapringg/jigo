# Property and mutation tests

## Property tests

For parsers, encoders and config merging, add `fast-check` and `@fast-check/vitest` to the package and write
round-trip or differential properties with `test.prop`, which jigo's lint treats as a test block. Fix the seed in a
fixture that `vitest.config.ts` lists in `setupFiles`, so CI reruns the same cases.

```ts
import { fc, test } from "@fast-check/vitest";
import { expect } from "vitest";

import { decode, encode } from "#/pack.ts";

test.prop([fc.string()])("decode reverses encode", (text) => {
  expect.hasAssertions();
  expect(decode(encode(text))).toBe(text);
});
```

```ts
import { fc } from "@fast-check/vitest";

fc.configureGlobal({ seed: 42, numRuns: 200 });
```

## Mutation tests

For money, authorization and data-integrity modules, add `@stryker-mutator/core` and
`@stryker-mutator/vitest-runner`, list only those modules in `mutate`, and git-ignore `reports/` and `.stryker-tmp/`.

```js
export default {
  testRunner: "vitest",
  mutate: ["src/pack.ts"],
  incremental: true,
  thresholds: { high: 90, low: 80, break: 80 },
  reporters: ["clear-text", "progress"],
};
```

Run `pnpm --filter <package> exec stryker run` in a workflow on pushes to main or on a schedule, not in PR CI,
and cache `reports/stryker-incremental.json` between runs.

## Next.js navigation and prefetch tests

For Next.js apps, keep navigation and prefetch tests local-only (never in PR CI) so pushes stay fast while Ratchet
enforces them before done. Add `playwright` and `@next/playwright` as devDependencies in the web app, expose the
testing API only when `NAVIGATION_TEST=1` in `next.config.mts`, add `"test:navigation": "jigo navigation"` to the root
`package.json`, and write a thin route spec using `runNavigationTest` from `@mapringg/jigo/web/navigation`.

```ts
import { runNavigationTest } from "@mapringg/jigo/web/navigation";
import { instant } from "@next/playwright";
import next from "next";
import { chromium } from "playwright";

await runNavigationTest({
  modules: { next, chromium, instant },
  cookies: [{ name: "session", value: crypto.randomUUID() }],
  api: {
    envVar: "API_URL",
    handle(_req, { path, hold }) {
      if (path === "/api/items") return { body: { items: [{ id: "alpha", name: "Alpha" }] } };
      if (path === "/api/items/alpha") return hold({ body: { id: "alpha", name: "Alpha" } });
      return { status: 404, body: {} };
    },
  },
  routes: [
    {
      name: "Item",
      from: "/items",
      to: "/items/alpha",
      skeleton: 'main > div[aria-hidden="true"]',
      content: (page) => page.locator("article"),
    },
  ],
});
```

`jigo navigation` skips in milliseconds when unrelated files change, installs Chromium's headless shell only if
missing, builds the app with `NAVIGATION_TEST=1`, and runs the spec against a loopback-isolated server with external
browser requests blocked. Pass `--app <dir>`, `--script <path>`, `--base <ref>`, `--watch <regex>`, or `--force` when
a repo differs from the defaults (`apps/web` or `.`, `src/lib/navigation.ts`). The shipped Ratchet guardrail watches
`apps/web` and root apps by default.
