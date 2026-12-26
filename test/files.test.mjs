import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { listFiles } from "../core/files.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

test("a file that Git ignores is left out, also a dotfile and an escaped pattern", (t) => {
  const root = tree(t, {
    ".gitignore": "*.local\n/cache/*\n\\#x.md\n",
    ".env.local": "",
    "#x.md": "",
    "cache/.d": "",
    "apps/web/.env.local": "",
    "apps/web/.env.example": "",
  });
  initRepo(root);
  deepEqual(listFiles(root), [".gitignore", "apps/web/.env.example"]);
});
