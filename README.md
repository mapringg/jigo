# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that cannot reach real services.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`, and extend `@mapringg/jigo/tsconfig.json`. In the API's `tsconfig.json`, set `"types": ["bun-types", "bun-types/vitest"]`.
2. Add the scripts `"check": "jigo check"` and `"test": "jigo test"`.
3. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`.

The testing tools, `@mapringg/jigo/e2e/*` and `@mapringg/jigo/evals`, run on Node 26, because the e2e runner does.

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts).
