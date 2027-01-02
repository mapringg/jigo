import nodePath from "node:path";

import { expect, test } from "vitest";

import { inOrder, inRepo, layoutProblems, problemsOf } from "../rules/repo.ts";

const CHECK = nodePath.join(import.meta.dirname, "../../src/commands/check.ts");

const versionProblems = async () => problemsOf("versionProblems", "", CHECK);

test("a wrong base stops the check instead of comparing with itself", async () => {
  expect.hasAssertions();
  await expect(
    inRepo({}, async () => layoutProblems("missing")),
  ).rejects.toThrow("Git does not know missing");
});

test("every file names the Bun version in use", async () => {
  expect.hasAssertions();
  const wrong = await inRepo(
    {
      "mise.toml": 'bun = "1.4.0"\n',
      Dockerfile:
        "FROM oven/bun:latest\nFROM oven/bun AS a\nFROM oven/bun:1.5.0-beta.5\nFROM oven/bun:1.5.0-slim\n",
      "apps/api/mise.toml": "bun = 'latest'\n",
    },
    versionProblems,
  );
  expect(wrong).toHaveLength(5);
  await expect(
    inRepo(
      {
        "mise.toml": `bun = "${Bun.version}"\n`,
        ".github/workflows/ci.yml": `uses: oven-sh/setup-bun@0123abc\nbun-version: '${Bun.version}'\n`,
      },
      versionProblems,
    ),
  ).resolves.toStrictEqual([]);
  await expect(inRepo({}, versionProblems)).resolves.toHaveLength(1);
});

test("a script of a skill is linted in each agent's folder, and a linked one only where it stands", async () => {
  expect.hasAssertions();
  const found = await inRepo(
    Object.fromEntries(
      [".claude/skills/a", ".codex/skills/b", ".gemini/skills/c"].map(
        (folder) => [`${folder}/scripts/run.ts`, "debugger;\n"],
      ),
    ),
    async () => {
      await Bun.$`ln -s ../../.claude/skills/a .codex/skills/a`;
      await Bun.$`ln -s ../../.claude/skills/a .gemini/skills/a`;
      const code = `const { LINT, tool } = await import("${CHECK}"); console.log((await tool("Lint", [...LINT, "-f", "unix"])).join());`;
      return Bun.$`bun -e ${code}`.text();
    },
  );
  const files = Array.from(
    found.matchAll(/^(?<file>\S+run\.ts):.+no-debugger/gmu),
    ({ groups }) => groups?.file ?? "",
  );
  expect(inOrder(files), found).toStrictEqual([
    ".claude/skills/a/scripts/run.ts",
    ".codex/skills/b/scripts/run.ts",
    ".gemini/skills/c/scripts/run.ts",
  ]);
});
