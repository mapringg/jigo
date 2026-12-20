import { deepEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import "./git.mjs";

const ROOT = join(import.meta.dirname, "..");
const ADOPTERS = new Set([
  "e9b2a6cde481bed52c7fbfa7c31ff8a72a256e066348b5b5e5053056c9f1b5ef",
  "20e732b581d9cc072e878546f9d520d8b38f775e8dafdf0914b0f5bea6a866a8",
  "900d981a1322cc326197be22b352285eff6efa78c6c9bacf8a713d3ba32ca0cf",
  "f67440c04537f7bf0f6935c76d93cdba83400e2d8e9e5e89897f810f277a7d22",
]);
const hash = (word) => createHash("sha256").update(word).digest("hex");

test("tracked files call adopter repos repo-a, repo-b and repo-c, never their real names", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const named = files.filter((file) => {
    const words =
      readFileSync(join(ROOT, file), "latin1")
        .toLowerCase()
        .match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
    return words.some((word) => ADOPTERS.has(hash(word)));
  });
  deepEqual(named, []);
});
