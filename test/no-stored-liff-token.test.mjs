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
      'import liff from "@line/liff";\n\nexport const save = () => sessionStorage.setItem("me", liff.getIDToken() ?? "");\n',
    "apps/liff/src/lib/key.ts":
      'const KEY = "app.session";\n\nexport const save = (id: string) => globalThis.sessionStorage.setItem(KEY, id);\n',
    "apps/liff/src/lib/jwt.ts": "export const save = (jwt: string) => {\n  localStorage.saved = jwt;\n};\n",
    "apps/liff/src/lib/auth.ts": 'export const save = (user: string) => {\n  localStorage["x-auth"] = user;\n};\n',
    "apps/liff/src/lib/wrapped.ts":
      "const area = () => localStorage;\n\nexport const save = (accessToken: string) => area().setItem(`me`, accessToken);\n",
    "apps/liff/src/lib/computed.ts":
      'import liff from "@line/liff";\n\nexport const save = () => localStorage["setItem"]("me", liff.getAccessToken() ?? "");\n',
    "apps/liff/src/lib/alias.ts":
      "const store = sessionStorage;\n\nexport const save = (token: string) => {\n  store.saved = token;\n};\n",
    "apps/liff/src/lib/bracket.ts":
      'export const save = (token: string) => window["localStorage"].setItem("me", token);\n',
    "apps/liff/src/lib/awaited.ts":
      'declare const getSessionToken: () => Promise<string>;\n\nexport const save = async () => {\n  const value = await getSessionToken();\n  localStorage.setItem("me", value);\n};\n',
    "apps/liff/src/lib/shadowed.ts":
      'import liff from "@line/liff";\n\nexport const save = () => {\n  const value = liff.getAccessToken() ?? "";\n  localStorage.setItem("me", value);\n};\nexport const other = () => {\n  const value = "home";\n  return value;\n};\n',
  });
  deepEqual(ruleFiles(result, "no-stored-liff-token"), [
    "apps/liff/src/lib/access.ts",
    "apps/liff/src/lib/alias.ts",
    "apps/liff/src/lib/auth.ts",
    "apps/liff/src/lib/awaited.ts",
    "apps/liff/src/lib/bracket.ts",
    "apps/liff/src/lib/computed.ts",
    "apps/liff/src/lib/id.ts",
    "apps/liff/src/lib/jwt.ts",
    "apps/liff/src/lib/key.ts",
    "apps/liff/src/lib/local.ts",
    "apps/liff/src/lib/shadowed.ts",
    "apps/liff/src/lib/wrapped.ts",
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
      'export const mark = () => sessionStorage.setItem("app.relogin", "1");\nexport const marked = () => sessionStorage.getItem("app.relogin") === "1";\n',
    "apps/liff/src/lib/demo.ts":
      "export const keep = (key: string, value: string) => {\n  window.localStorage[key] = value;\n};\n",
    "apps/liff/src/lib/author.ts": 'export const save = (author: string) => localStorage.setItem("author", author);\n',
    "apps/liff/src/lib/forget.ts":
      'export const forget = () => {\n  localStorage.removeItem("app.session");\n  return localStorage.getItem("token");\n};\n',
    "apps/liff/src/lib/db.ts": 'export const open = () => indexedDB.open("token");\n',
    "apps/liff/src/lib/keys.ts":
      'const keys = { home: "app.home", session: "app.session" };\n\nexport const save = () => localStorage.setItem(keys.home, "data");\n',
    "apps/liff/src/lib/flag.ts":
      'import liff from "@line/liff";\n\nexport const mark = () => {\n  const relogin = !liff.getAccessToken();\n  sessionStorage.setItem("app.relogin", String(relogin));\n};\n',
    "apps/liff/src/lib/stores.ts":
      'const stores = { memory: new Map<string, string>(), browser: localStorage };\n\nexport const save = (token: string) => stores.memory.set("token", token);\nexport const keep = (token: string) => {\n  const box = { setItem: (key: string, value: string) => stores.memory.set(key, value) };\n  box.setItem("token", token);\n};\n',
    "apps/liff/src/lib/param.ts":
      'export const save = (localStorage: Map<string, string>, token: string) => {\n  localStorage["token"] = token;\n};\n',
    "apps/liff/src/lib/ternary.ts":
      'import liff from "@line/liff";\n\nexport const mark = () => {\n  sessionStorage.setItem("app.relogin", liff.getAccessToken() ? "0" : "1");\n  sessionStorage.setItem("app.seen", String(Boolean(liff.getIDToken())));\n};\n',
    "apps/liff/src/lib/const-keys.ts":
      'const keys = { home: "app.home", session: "app.session" } as const;\n\nexport const save = () => localStorage.setItem(keys.home, "data");\n',
    "apps/liff/src/lib/parsed.ts":
      'export const load = (token: string) => {\n  const state = JSON.parse(localStorage.getItem("home") ?? "{}");\n  state.token = token;\n  return state;\n};\n',
    "apps/liff/src/lib/fetched.ts":
      'import liff from "@line/liff";\n\nexport const keep = async () => {\n  const response = await fetch("/api/home", { headers: { Authorization: `Bearer ${liff.getAccessToken()}` } });\n  const home = await response.json();\n  localStorage.setItem("home", JSON.stringify(home));\n};\n',
    "apps/liff/src/lib/loader.ts":
      'import liff from "@line/liff";\n\ndeclare const fetchHome: (token: string | null) => Promise<object>;\n\nconst loadHome = async () => {\n  const token = liff.getAccessToken();\n  return fetchHome(token);\n};\n\nexport const keep = async () => {\n  const home = await loadHome();\n  localStorage.setItem("home", JSON.stringify(home));\n};\n',
    "apps/liff/src/lib/copy.ts":
      'export const copy = () => localStorage.setItem("home", sessionStorage.getItem("home") ?? "");\n',
    "apps/liff/src/lib/cache.ts":
      'const cache = new Map<string, string>();\nconst memory = { setItem: (key: string, value: string) => cache.set(key, value) };\n\nexport const save = (token: string) => memory.setItem("token", token);\n',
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
