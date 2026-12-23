import { deepEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import "./git.mjs";

const log = (...args) =>
  execFileSync("git", ["log", "--format=%h%x00%an%x00%B%x1e", ...args], { cwd: import.meta.dirname, encoding: "utf8" })
    .split("\x1e")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha, author, message] = entry.split("\0");
      return { sha, author, lines: message.split("\n").filter((line) => line.trim()) };
    });

const long = (commits) => commits.filter(({ lines }) => lines.length > 1).map(({ sha, lines }) => `${sha} ${lines[0]}`);

test("every new commit in this repo is one subject line, with no description or trailers", () => {
  const branch = log("origin/main..HEAD").filter(({ author }) => author !== "dependabot[bot]");
  deepEqual(long([...branch, ...log("-1", "HEAD")]), []);
});
