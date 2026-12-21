import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

const liff = JSON.stringify({ dependencies: { "@line/liff": "2.32.1", vite: "7.0.0" } });

test("stored LIFF token rule flags tokens written to browser storage", (t) => {
  const result = lint(t, {
    "apps/liff/package.json": liff,
    "apps/liff/src/lib/local.ts": 'export const save = (value: string) => localStorage.setItem("token", value);\n',
    "apps/liff/src/lib/access.ts":
      'import liff from "@line/liff";\n\nexport const save = () => window.localStorage.setItem("me", liff.getAccessToken() ?? "");\n',
    "apps/liff/src/lib/id.ts":
      'import liff from "@line/liff";\n\nexport const save = () => sessionStorage.setItem("me", liff.getIDToken()!);\n',
    "apps/liff/src/lib/declared.ts":
      'import liff from "@line/liff";\n\nexport const save = () => {\n  const value = liff.getAccessToken();\n  if (value) {\n    localStorage.setItem("me", value);\n  }\n  sessionStorage.setItem("me", value ?? "");\n};\n',
    "apps/liff/src/lib/fallback.ts":
      'import liff from "@line/liff";\n\nexport const save = (cached: string | null) => localStorage.setItem("me", cached ?? liff?.getAccessToken()!);\n',
    "apps/liff/src/lib/template.ts":
      "export const save = (id: string, value: string) => globalThis.sessionStorage.setItem(`app.${id}.session`, value);\n",
    "apps/liff/src/lib/jwt.ts": "export const save = (value: string) => {\n  localStorage.jwt = value;\n};\n",
    "apps/liff/src/lib/auth.ts": 'export const save = (user: string) => {\n  localStorage["x-auth"] = user;\n};\n',
  });
  deepEqual(ruleFiles(result, "no-stored-liff-token"), [
    "apps/liff/src/lib/access.ts",
    "apps/liff/src/lib/auth.ts",
    "apps/liff/src/lib/declared.ts",
    "apps/liff/src/lib/declared.ts",
    "apps/liff/src/lib/fallback.ts",
    "apps/liff/src/lib/id.ts",
    "apps/liff/src/lib/jwt.ts",
    "apps/liff/src/lib/local.ts",
    "apps/liff/src/lib/template.ts",
  ]);
});

test("stored LIFF token rule passes app data, reads, removals and apps without LIFF", (t) => {
  const result = lint(t, {
    "apps/liff/package.json": liff,
    "apps/liff/src/lib/token.ts":
      "let current: string | undefined;\nexport const save = (token: string) => {\n  current = token;\n};\nexport const read = () => current;\n",
    "apps/liff/src/lib/home.ts":
      'const KEY = "app.home";\n\nexport const save = (home: object) => localStorage.setItem(KEY, JSON.stringify({ home, at: Date.now() }));\n',
    "apps/liff/src/lib/relogin.ts":
      'import liff from "@line/liff";\n\nexport const mark = () => sessionStorage.setItem("app.relogin", liff.getAccessToken() ? "0" : "1");\nexport const marked = () => sessionStorage.getItem("app.relogin") === "1";\n',
    "apps/liff/src/lib/demo.ts":
      "export const keep = (key: string, value: string) => {\n  window.localStorage[key] = value;\n};\n",
    "apps/liff/src/lib/author.ts": 'export const save = (author: string) => localStorage.setItem("author", author);\n',
    "apps/liff/src/lib/forget.ts":
      'export const forget = () => {\n  localStorage.removeItem("app.session");\n  return localStorage.getItem("token");\n};\n',
    "apps/liff/src/lib/words.ts":
      'export const save = (value: string) => {\n  localStorage.setItem("editor.tokenizer", value);\n  localStorage.setItem("design-tokens", value);\n  sessionStorage.setItem("oauth.redirectUri", value);\n};\n',
    "apps/liff/src/lib/mock.ts":
      'const localStorage = new Map<string, string>();\n\nexport const save = (token: string) => {\n  localStorage["token"] = token;\n};\n',
    "apps/liff/src/lib/window.ts":
      'const window = { localStorage: new Map<string, string>() };\n\nexport const save = (value: string) => window.localStorage.set("token", value);\nexport const keep = (value: string) => {\n  window.localStorage["token"] = value;\n};\n',
    "apps/liff/src/lib/copy.ts":
      'export const copy = () => localStorage.setItem("home", sessionStorage.getItem("home") ?? "");\n',
    "apps/liff/src/lib/cache.ts":
      'const cache = new Map<string, string>();\n\nexport const save = (token: string) => cache.set("token", token);\n',
    "apps/liff/src/lib/fetched.ts":
      'import liff from "@line/liff";\n\nexport const keep = async () => {\n  const response = await fetch("/api/home", { headers: { Authorization: `Bearer ${liff.getAccessToken()}` } });\n  localStorage.setItem("home", JSON.stringify(await response.json()));\n};\n',
    "apps/web/package.json": JSON.stringify({ dependencies: { vite: "7.0.0" } }),
    "apps/web/src/lib/token.ts": 'export const save = (token: string) => localStorage.setItem("token", token);\n',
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

  export const saveHome = (home: string) => localStorage.setItem("home", home);
  `,
    },
  }));
