# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that cannot reach real services.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`, and extend `@mapringg/jigo/tsconfig.json`.
2. Add the scripts `"check": "jigo check"` and `"test": "jigo test"`.
3. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`.

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts).
