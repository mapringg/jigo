import { equal } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import "./git.mjs";

const ROOT = join(import.meta.dirname, "..");

test("the vendored pstack skills match their local patch", () => {
  const result = spawnSync(
    "git",
    ["apply", "--check", "--reverse", "--directory=vendor/pstack", "vendor/pstack/local.patch"],
    { cwd: ROOT, encoding: "utf8" },
  );
  equal(result.stderr, "");
  equal(result.status, 0);
});
