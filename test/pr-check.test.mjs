import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { test } from "node:test";

import { repositoryDocProblems } from "../core/docs.mjs";
import { initRepo } from "./git.mjs";

const files = {
  "README.md": "# Example\n\nExercises the standard.\n\n## Quick start\n\n```sh\npnpm check\n```\n",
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
  pull_request: {
    number: 7,
    title: "Allow a test",
    body,
    user: { type },
    base: { sha: "a", repo: { full_name: "acme/app" } },
    head: { sha: "b" },
  },
});

async function runCheck(root, event, cache, { eventName = "pull_request", current = event.pull_request, status } = {}) {
  const eventPath = join(root, "event.json");
  writeFileSync(eventPath, JSON.stringify(event));
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(`${request.url} ${request.headers.authorization}`);
    response.writeHead(status ?? 200, { "content-type": "application/json" });
    response.end(JSON.stringify(current));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const child = spawn(process.execPath, [check], {
      cwd: root,
      env: {
        ...process.env,
        GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
        GITHUB_EVENT_NAME: eventName,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_TOKEN: "test-token",
        XDG_CACHE_HOME: cache,
      },
    });
    const closed = new Promise((resolve) => child.on("close", resolve));
    const stderr = await text(child.stderr);
    return { status: await closed, stderr, requests };
  } finally {
    server.close();
  }
}

test("the standalone check validates a shell-only repository", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-pr-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  initRepo(root);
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
    return runCheck(root, event, cache, { eventName });
  };

  const invalid = await run("");
  equal(invalid.status, 1);
  match(invalid.stderr, /Body: start with ## Summary/);
  const body =
    "## Summary\n\n```\nsetup script\n```\n\n## Evidence\n\nBefore: missing script\nAfter: shell syntax passes\n\n## Merge Danger\n\nDoor: two-way\nBlast Radius: setup\n";
  writeFileSync(join(root, "AGENTS.md"), files["AGENTS.md"]);
  writeFileSync(join(root, "README.md"), "Setup steps\n");
  const missing = await run(body);
  equal(missing.status, 1);
  match(missing.stderr, /README\.md:1: Start with a # heading naming the project\./);
  writeFileSync(join(root, "README.md"), files["README.md"]);
  mkdirSync(join(root, "nested"));
  writeFileSync(join(root, "nested", "AGENTS.md"), files["AGENTS.md"]);
  const valid = await run(body);
  equal(valid.status, 0, valid.stderr);
  writeFileSync(join(root, "nested", "README.md"), files["README.md"]);
  writeFileSync(join(root, "nested", "AGENTS.md"), "# Wrong\n\n## Rules\n\n- Run the check.\n  From the repo root.\n");
  const drift = await run(body);
  equal(drift.status, 1);
  match(drift.stderr, /nested\/AGENTS\.md:1: Start with # AGENTS\.md\./);
  match(drift.stderr, /nested\/AGENTS\.md:6: Use ## Rules/);
  match(drift.stderr, /nested\/README\.md:1: Keep the repository's README\.md at the root\./);
  const link = "[Workflow](https://example.com/" + "a".repeat(150) + ")";
  writeFileSync(join(root, "nested", "AGENTS.md"), files["AGENTS.md"] + "- Follow " + link + ".\n");
  rmSync(join(root, "nested", "README.md"));
  equal((await run(body)).status, 0);
  writeFileSync(join(root, "README.md"), `${files["README.md"]}\n${"word ".repeat(80)}\n`);
  const length = await run(body);
  equal(length.status, 1);
  match(length.stderr, /README\.md:1: Cut the README to 80 words \(currently 92\)/);
  writeFileSync(join(root, "README.md"), files["README.md"]);
  writeFileSync(join(root, "nested", "AGENTS.md"), files["AGENTS.md"] + "<!-- BEGIN:broken -->\n");
  match((await run(body)).stderr, /Remove handwritten comments/);
  equal((await run("", "push")).status, 0);
  const unread = await run(body, "pull_request", "missing");
  equal(unread.status, 1);
  match(unread.stderr, /Diff: could not list the files this PR changes/);
  match(unread.stderr, /Commits: could not read this PR's commits/);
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
  const attributed = await runCheck(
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
  initRepo(root);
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

test("the standalone check rejects After: evidence uploaded before the latest push", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-pr-stale-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (...args) => git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", ...args);
  for (const name of ["README.md", "AGENTS.md"]) writeFileSync(join(root, name), files[name]);
  initRepo(root);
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

  const stale = await run(media(first, "after"));
  equal(stale.status, 1);
  match(stale.stderr, /the After: upload comes from an older commit than this PR's head/);
  const fresh = await run(media(head, "after"));
  equal(fresh.status, 0, fresh.stderr);
});

function prRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "jigo-pr-files-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  const write = (name, content = `export "${name}";\n`) => writeFileSync(join(root, name), content);
  const save = () => {
    git("add", "-A");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "Save");
    return git("rev-parse", "HEAD");
  };
  const cache = fakeRatchet(join(root, ".git", "cache"), 100);
  const body =
    "## Summary\n\n```\ntests\n```\n\n## Evidence\n\nBefore: slow\nAfter: fast\n\n## Merge Danger\n\nDoor: two-way\nBlast Radius: tests\n";
  const run = (base, head, type) => {
    const event = pullRequest(body, type);
    event.pull_request.base.sha = base;
    event.pull_request.head.sha = head;
    return runCheck(root, event, cache);
  };
  for (const name of ["README.md", "AGENTS.md"]) write(name, files[name]);
  initRepo(root);
  return { root, git, write, save, run };
}

test("adding, changing or deleting tests needs no screenshots, but deleting a component does", async (t) => {
  const { root, git, write, save, run } = prRepo(t);
  for (const name of ["card.tsx", "card.test.tsx", "list.test.tsx", "list.fixture.tsx"]) write(name);
  const base = save();

  write("new.test.tsx", "export const added = 1;\n");
  write("card.test.tsx", "export const changed = 1;\n");
  for (const name of ["list.test.tsx", "list.fixture.tsx"]) rmSync(join(root, name));
  const tests = save();
  const passed = await run(base, tests);
  equal(passed.status, 0, passed.stderr);

  git("mv", "card.tsx", "card.fixture.tsx");
  const failed = await run(tests, save());
  equal(failed.status, 1);
  match(failed.stderr, /this PR changes UI files/);
});

test("only the PR's own UI changes need screenshots, also when its base has moved on", async (t) => {
  const { root, git, write, save, run } = prRepo(t);
  const start = save();
  write("page.tsx");
  const base = save();
  git("switch", "-q", "--detach", start);
  write("server.ts");
  const server = save();
  const behind = await run(base, server);
  equal(behind.status, 0, behind.stderr);

  write("card.tsx");
  const own = await run(base, save());
  equal(own.status, 1);
  match(own.stderr, /this PR changes UI files/);

  writeFileSync(join(root, ".git", "shallow"), `${start}\n`);
  const shallow = await run(base, server);
  equal(shallow.status, 1);
  match(shallow.stderr, /Diff: could not list the files this PR changes.* Check out with fetch-depth: 0\./);
  match(shallow.stderr, /Commits: could not read this PR's commits.* Check out with fetch-depth: 0\./);
  const bot = await run(base, server, "Bot");
  equal(bot.status, 1);
  match(bot.stderr, /Commits: could not read/);
});

test("a re-run checks the PR's current title and body, not the ones in its event", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-pr-rerun-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  for (const name of ["README.md", "AGENTS.md"]) writeFileSync(join(root, name), files[name]);
  initRepo(root);
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "Base");
  const sha = git("rev-parse", "HEAD");
  const cache = fakeRatchet(join(root, ".git", "cache"), 100);
  const good = {
    title: "Allow a test",
    body: "## Summary\n\n```\nsetup\n```\n\n## Evidence\n\nBefore: fails\nAfter: passes\n\n## Merge Danger\n\nDoor: two-way\nBlast Radius: setup\n",
  };
  const bad = { title: "fix: a test", body: "" };
  const run = (stale, options) => {
    const event = pullRequest("");
    Object.assign(event.pull_request, stale, { head: { sha } });
    event.pull_request.base.sha = sha;
    return runCheck(root, event, cache, options);
  };

  const fixed = await run(bad, { current: good });
  equal(fixed.status, 0, fixed.stderr);
  deepEqual(fixed.requests, ["/repos/acme/app/pulls/7 Bearer test-token"]);
  const broken = await run(good, { current: bad });
  equal(broken.status, 1);
  match(broken.stderr, /Title: drop the type\(scope\): prefix/);
  match(broken.stderr, /Body: start with ## Summary/);
  const denied = await run(good, { status: 403 });
  equal(denied.status, 1);
  match(
    denied.stderr,
    /could not read the current title and body from GitHub \(HTTP 403\)\. Give the job pull-requests: read/,
  );
});
