import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const evidence = join(import.meta.dirname, "../core/cli/evidence.mjs");
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

function tool(bin, name, script) {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "jigo-evidence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  mkdirSync(repo);
  mkdirSync(bin);
  execFileSync("git", ["init", "-q", "--bare", join(root, "origin.git")]);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["remote", "add", "origin", join(root, "origin.git")], { cwd: repo });
  writeFileSync(join(repo, "clip.mp4"), "not really a video");
  const run = (path, ...args) =>
    spawnSync(process.execPath, [evidence, "--dry-run", ...args], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: path,
        XDG_CACHE_HOME: join(root, "cache"),
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  return { root, repo, bin, run };
}

test("jigo evidence turns a video into an inline GIF without touching the input", (t) => {
  const { root, repo, bin, run } = setup(t);
  tool(
    bin,
    "gh",
    `case "$1 $2" in\n  "repo view") echo acme/app ;;\n  "pr view") echo '{"number":7,"headRefOid":"${HEAD}"}' ;;\nesac`,
  );
  const log = join(root, "ffmpeg.log");
  tool(bin, "ffmpeg", `printf '%s\\n' "$@" > '${log}'\nfor last; do :; done\nprintf GIF89a > "$last"`);

  const result = run(`${bin}:${join(GIT, "..")}`, "clip.mp4");
  equal(result.status, 0, result.stderr);
  match(
    result.stdout,
    new RegExp(
      `^!\\[clip\\]\\(https://github\\.com/acme/app/raw/[0-9a-f]{40}/pr/7/${HEAD}/clip-[0-9a-f]{32}\\.gif\\)\\n$`,
    ),
  );
  const args = readFileSync(log, "utf8").trim().split("\n");
  deepEqual(args.slice(0, 6), ["-v", "error", "-y", "-i", "clip.mp4", "-vf"]);
  match(args[6], /fps=12,scale='min\(960,iw\)'.*palettegen.*paletteuse/);
  equal(readFileSync(join(repo, "clip.mp4"), "utf8"), "not really a video");
});

test("jigo evidence explains that ffmpeg is needed for video clips", (t) => {
  const { bin, run } = setup(t);
  const result = run(bin, "clip.mp4");
  equal(result.status, 1);
  equal(result.stderr, "jigo evidence needs ffmpeg to turn clip.mp4 into an inline GIF; install ffmpeg and rerun.\n");
});
