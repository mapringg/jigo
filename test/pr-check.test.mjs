import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { repositoryDocProblems } from "../core/docs.mjs";

const files = {
  "README.md": "# Example\n\nExercises the standard.\n\n## Quick start\n\nRun the check.\n",
  "AGENTS.md": "# AGENTS.md\n\n## Rules\n\n- Run the check.\n",
  "apps/web/src/lib/log.ts": "export const a = 1;\n",
  "apps/web/src/lib/time.ts": "export const b = 1;\n",
};

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../ratchet/release.json"), "utf8"));
const check = join(import.meta.dirname, "../core/cli/check-pr.mjs");

function fakeRatchet(cache, tokens, diagnostics = []) {
  const bin = join(cache, "mapringg-jigo", `ratchet-${version}`, "ratchet");
  mkdirSync(dirname(bin), { recursive: true });
  const report = JSON.stringify({ version: 1, diagnostics, summary: { always_loaded_tokens: tokens } });
  writeFileSync(
    bin,
    `#!/bin/sh\n[ "$1" = --version ] && echo "ratchet ${version}" && exit 0\n[ "$*" = "lint --json" ] && cat <<'EOF'\n${report}\nEOF\n`,
  );
  chmodSync(bin, 0o755);
  return cache;
}

const pullRequest = (body, type = "User") => ({
  pull_request: { number: 7, title: "Allow a test", body, user: { type }, base: { sha: "a" }, head: { sha: "b" } },
});

function runCheck(root, event, cache, eventName = "pull_request") {
  const eventPath = join(root, "event.json");
  writeFileSync(eventPath, JSON.stringify(event));
  return spawnSync(process.execPath, [check], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: eventPath, XDG_CACHE_HOME: cache },
  });
}

test("the standalone check validates a shell-only repository", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-pr-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "Base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(root, "setup.sh"), "true\n");
  git("add", "setup.sh");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "Add script");
  const head = git("rev-parse", "HEAD");

  const cache = fakeRatchet(join(root, ".git", "cache"), 100);
  const run = (body, eventName = "pull_request", from = base) => {
    const event = pullRequest(body);
    event.pull_request.base.sha = from;
    event.pull_request.head.sha = head;
    return runCheck(root, event, cache, eventName);
  };

  const invalid = run("");
  equal(invalid.status, 1);
  match(invalid.stderr, /Body: start with ## Summary/);
  const body =
    "## Summary\n\n```\nsetup script\n```\n\n## Evidence\n\nBefore: missing script\nAfter: shell syntax passes\n\n## Merge Danger\n\nDoor: two-way\nBlast Radius: setup\n";
  writeFileSync(join(root, "AGENTS.md"), files["AGENTS.md"]);
  writeFileSync(join(root, "README.md"), "Setup steps\n");
  const missing = run(body);
  equal(missing.status, 1);
  match(missing.stderr, /README\.md:1: Start with a # heading naming the project\./);
  writeFileSync(join(root, "README.md"), files["README.md"]);
  mkdirSync(join(root, "nested"));
  writeFileSync(join(root, "nested", "AGENTS.md"), files["AGENTS.md"]);
  const valid = run(body);
  equal(valid.status, 0, valid.stderr);
  writeFileSync(join(root, "nested", "README.md"), files["README.md"]);
  writeFileSync(join(root, "nested", "AGENTS.md"), "# Wrong\n\n## Rules\n\n- Run the check.\n  From the repo root.\n");
  const drift = run(body);
  equal(drift.status, 1);
  match(drift.stderr, /nested\/AGENTS\.md:1: Start with # AGENTS\.md\./);
  match(drift.stderr, /nested\/AGENTS\.md:6: Use ## Rules/);
  match(drift.stderr, /nested\/README\.md:1: Keep the repository's README\.md at the root\./);
  const link = "[Workflow](https://example.com/" + "a".repeat(150) + ")";
  writeFileSync(join(root, "nested", "AGENTS.md"), files["AGENTS.md"] + "- Follow " + link + ".\n");
  rmSync(join(root, "nested", "README.md"));
  equal(run(body).status, 0);
  writeFileSync(join(root, "README.md"), files["README.md"] + "\n" + "a".repeat(50) + "\n" + "b".repeat(50) + "\n");
  const length = run(body);
  equal(length.status, 1);
  match(length.stderr, /README\.md:9: Shorten this text to 100 visible characters \(currently 101\)/);
  writeFileSync(join(root, "README.md"), files["README.md"]);
  writeFileSync(join(root, "nested", "AGENTS.md"), files["AGENTS.md"] + "<!-- BEGIN:broken -->\n");
  match(run(body).stderr, /Remove handwritten comments/);
  equal(run("", "push").status, 0);
  const unread = run(body, "pull_request", "missing");
  equal(unread.status, 1);
  match(unread.stderr, /Diff: could not list the files this PR changes/);
  writeFileSync(join(root, "setup.sh"), "true\ntrue\n");
  git("add", "setup.sh");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "Run twice\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
  );
  const attributed = runCheck(
    root,
    {
      pull_request: { ...pullRequest(body).pull_request, base: { sha: base }, head: { sha: git("rev-parse", "HEAD") } },
    },
    cache,
  );
  equal(attributed.status, 1);
  match(
    attributed.stderr,
    /Commit [0-9a-f]{7}: drop the AI attribution "Co-Authored-By: Claude <noreply@anthropic\.com>"/,
  );
});

test("a scoped AGENTS.md may hold only the block Next.js generates", (t) => {
  const block = (name) => `<!-- BEGIN:${name} -->\n\n## Generated\n\nRead the docs.\n\n<!-- END:${name} -->\n`;
  const next = block("nextjs-agent-rules");
  const root = mkdtempSync(join(tmpdir(), "jigo-scoped-docs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "apps/web"), { recursive: true });
  for (const name of ["README.md", "AGENTS.md"]) writeFileSync(join(root, name), files[name]);
  const problems = (scoped) => {
    writeFileSync(join(root, "apps/web/AGENTS.md"), scoped);
    return repositoryDocProblems(root);
  };
  const missing = "apps/web/AGENTS.md:1: Add ## Rules or ## Sources with a scoped instruction.";

  deepEqual(problems(`# AGENTS.md\n\n${next}`), []);
  deepEqual(problems("# AGENTS.md\n"), [missing]);
  deepEqual(problems(`# AGENTS.md\n\n${block("other-tool")}`), [missing]);
  deepEqual(problems(`# AGENTS.md\n\n${next}\nRun the check.\n`), [
    "apps/web/AGENTS.md:11: Use ## Rules and optional ## Sources with flat, single-line bullets.",
    missing,
  ]);
});

test("the docs check runs ratchet lint and holds agent instructions to a token budget", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-guidance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const name of ["README.md", "AGENTS.md"]) writeFileSync(join(root, name), files[name]);
  const run = (tokens, budget = "", diagnostics = []) =>
    spawnSync(process.execPath, [check, "--docs"], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        XDG_CACHE_HOME: fakeRatchet(join(root, ".git", `cache-${tokens}`), tokens, diagnostics),
        JIGO_INSTRUCTION_TOKENS: budget,
      },
    });
  equal(run(3000).status, 0);
  const over = run(3001);
  equal(over.status, 1);
  match(over.stderr, /~3001 always-loaded tokens exceed the budget of 3000\. Move enforceable rules/);
  equal(run(3001, "4000").status, 0);
  match(run(10, "lots").stderr, /JIGO_INSTRUCTION_TOKENS: Set a positive whole number/);
  const diagnostics = [
    { file: "CLAUDE.md", line: 5, code: "E001", severity: "error", message: "needs a bad example" },
    { file: "AGENTS.md", line: 2, code: "W102", severity: "warning", message: "unchecked claim" },
  ];
  const broken = run(10, "", diagnostics);
  equal(broken.status, 1);
  equal(broken.stderr, "CLAUDE.md:5: E001 needs a bad example\n");
});

test("the standalone check rejects After: evidence uploaded before the latest push", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-pr-stale-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (...args) => git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", ...args);
  for (const name of ["README.md", "AGENTS.md"]) writeFileSync(join(root, name), files[name]);
  git("init");
  git("add", ".");
  commit("-m", "Base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(root, "view.tsx"), "export const View = 1;\n");
  git("add", "view.tsx");
  commit("-m", "Add view");
  const first = git("rev-parse", "HEAD");
  writeFileSync(join(root, "view.tsx"), "export const View = 2;\n");
  commit("-am", "Change view");
  const head = git("rev-parse", "HEAD");

  const cache = fakeRatchet(join(root, ".git", "cache"), 100);
  const media = (sha, name) =>
    `![${name}](https://github.com/acme/app/raw/${base}/pr/7/${sha}/${name}-d41d8cd98f00b204e9800998ecf8427e.png)`;
  const run = (after) => {
    const body = `## Summary\n\n\`\`\`\nview\n\`\`\`\n\n## Evidence\n\nBefore: ${media(first, "before")}\nAfter: ${after}\n\n## Merge Danger\n\nDoor: two-way\nBlast Radius: view\n`;
    const event = pullRequest(body);
    event.pull_request.base = { sha: base, repo: { full_name: "acme/app" } };
    event.pull_request.head.sha = head;
    return runCheck(root, event, cache);
  };

  const stale = run(media(first, "after"));
  equal(stale.status, 1);
  match(stale.stderr, /the After: upload comes from an older commit than this PR's head/);
  const fresh = run(media(head, "after"));
  equal(fresh.status, 0, fresh.stderr);
});
