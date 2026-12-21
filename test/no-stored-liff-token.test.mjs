import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

const liff = JSON.stringify({ dependencies: { "@line/liff": "2.32.1", vite: "7.0.0" } });

test("stored LIFF token rule bans browser storage in a LIFF app", (t) => {
  const result = lint(t, {
    "apps/liff/package.json": liff,
    "apps/liff/src/lib/local.ts": 'export const save = (token: string) => localStorage.setItem("token", token);\n',
    "apps/liff/src/lib/session.ts": 'export const read = () => window.sessionStorage.getItem("token");\n',
    "apps/liff/src/lib/db.ts": 'export const open = () => indexedDB.open("token");\n',
  });
  deepEqual(ruleFiles(result, "no-stored-liff-token"), [
    "apps/liff/src/lib/db.ts",
    "apps/liff/src/lib/local.ts",
    "apps/liff/src/lib/session.ts",
  ]);
});

test("stored LIFF token rule ignores apps without LIFF and in-memory tokens", (t) => {
  const result = lint(t, {
    "apps/liff/package.json": liff,
    "apps/liff/src/lib/token.ts":
      "let current: string | undefined;\nexport const save = (token: string) => {\n  current = token;\n};\nexport const read = () => current;\n",
    "apps/web/package.json": JSON.stringify({ dependencies: { vite: "7.0.0" } }),
    "apps/web/src/lib/theme.ts": 'export const theme = () => localStorage.getItem("theme");\n',
  });
  deepEqual(ruleFiles(result, "no-stored-liff-token"), []);
});

test("no-stored-liff-token fails the bad example and passes the good one", (t) =>
  examples(t, "no-stored-liff-token", {
    bad: {
      "apps/liff/package.json": `{ "dependencies": { "@line/liff": "2.32.1", "vite": "7.0.0" } }
  `,
      "apps/liff/src/lib/token.ts": `export const saveToken = (token: string) => localStorage.setItem("token", token);
  `,
    },
    good: {
      "apps/liff/package.json": `{ "dependencies": { "@line/liff": "2.32.1", "vite": "7.0.0" } }
  `,
      "apps/liff/src/lib/token.ts": `let current: string | undefined;
  
  export const saveToken = (token: string) => {
    current = token;
  };
  
  export const readToken = () => current;
  `,
    },
  }));
