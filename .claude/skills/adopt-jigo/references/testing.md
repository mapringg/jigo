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
