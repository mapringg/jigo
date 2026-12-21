import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("joined set-cookie rule bans reading Set-Cookie with get in any case", (t) => {
  const result = lint(t, {
    "packages/auth/src/lower.ts": 'export const cookie = (res: Response) => res.headers.get("set-cookie");\n',
    "packages/auth/src/upper.ts": "export const cookie = (res: Response) => res.headers.get('Set-Cookie');\n",
    "packages/auth/src/template.ts": "export const cookie = (res: Response) => res.headers.get(`set-cookie`);\n",
    "packages/auth/src/local.ts": 'export const cookie = (headers: Headers) => headers.get("set-cookie");\n',
  });
  deepEqual(ruleFiles(result, "no-joined-set-cookie"), [
    "packages/auth/src/local.ts",
    "packages/auth/src/lower.ts",
    "packages/auth/src/template.ts",
    "packages/auth/src/upper.ts",
  ]);
});

test("joined set-cookie rule allows getSetCookie and other headers", (t) => {
  const result = lint(t, {
    "packages/auth/src/each.ts":
      'export const forward = (res: Response, to: Headers) => {\n  for (const cookie of res.headers.getSetCookie()) to.append("set-cookie", cookie);\n};\n',
    "packages/auth/src/type.ts": 'export const type = (res: Response) => res.headers.get("content-type");\n',
    "packages/auth/src/map.ts":
      'export const cookies = (sent: Map<string, string[]>) => sent.get("set-cookie") ?? [];\n',
  });
  deepEqual(ruleFiles(result, "no-joined-set-cookie"), []);
});

test("no-joined-set-cookie fails the bad example and passes the good one", (t) =>
  examples(t, "no-joined-set-cookie", {
    bad: {
      "packages/auth/src/forward.ts": `export const forward = (from: Response, to: Headers) => to.set("set-cookie", from.headers.get("set-cookie") ?? "");
  `,
    },
    good: {
      "packages/auth/src/forward.ts": `export const forward = (from: Response, to: Headers) => {
    for (const cookie of from.headers.getSetCookie()) to.append("set-cookie", cookie);
  };
  `,
    },
  }));
