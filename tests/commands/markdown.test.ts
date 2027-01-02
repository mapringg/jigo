import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "../tree.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");
const README =
  "# Notes\n\nKeeps notes.\n\n## Quick start\n\n```sh\nmise install\nbun install\nbun run app up\n```\n";
const skill = (name: string, text = "") =>
  `---\nname: ${name}\ndescription: Use it for notes.\n---\n\n# Notes\n\n${text}`;
const PAGE = ".claude/skills/restore/SKILL.md";
const PROJECT = {
  ".gitignore": "*.local.ts\n",
  "README.md": README,
  "package.json": '{ "scripts": { "app": "a", "db:copy": "b" } }',
  "scripts/sql.ts": "",
  "apps/api/src/tags.ts": "",
  "apps/api/tsconfig.json": "{}",
};

function problemsIn(files: Record<string, string>, links: string[][] = []) {
  const cwd = tree({ ...PROJECT, ...files });
  for (const [to = "", at = ""] of links) {
    symlinkSync(to, path.join(cwd, at));
  }
  spawnSync("git", ["init", "-q"], { cwd });
  const { status, stderr } = spawnSync(process.execPath, [CLI, "markdown"], {
    cwd,
    encoding: "utf8",
  });
  const problems = stderr.split("\n").filter(Boolean);
  expect(status).toBe(problems.length === 0 ? 0 : 1);
  return problems;
}

test.each([
  ["more after the start", `${README}\nStop it with down.\n`],
  ["a second paragraph", README.replace("notes.\n", "notes.\n\nMore.\n")],
  ["a missing command", README.replace("mise install\n", "")],
  ["a long sentence", README.replace("Keeps notes.", "a".repeat(161))],
])("refuses a readme with %s", (_name, readme) => {
  expect.hasAssertions();
  expect(problemsIn({ "README.md": readme })).toStrictEqual([
    expect.stringContaining("README.md: Write only"),
  ]);
});

test("names the project's own commands and files that do not exist, and no others", () => {
  expect.hasAssertions();
  const text = `Run \`bun run app up\`, \`bun run --filter api db:copy\`, \`bun scripts/sql.ts "<statement>"\` and \`bun run evals:<name>\`.
Read \`tags.ts\`, \`#/tags.ts\`, \`scripts/*.ts\`, \`scripts/own.local.ts\`, \`apps/<app>/e2e\` and [this](../../../scripts/sql.ts).
Not ours: \`zanroo/other\`, \`/api/sessions\`, \`~/code/a.ts\`, \`application/json\`, \`api.log\`, \`Bun.SQL\`, \`https://a.test/b.ts\`.

\`\`\`sh
bun run gone && bun scripts/gone.ts
\`\`\`

Also \`bun run db:gone\`, \`apps/api/gone/\`, \`gone.tsx\`, \`scripts/gone-*.ts\` and [gone](gone.md).
`;
  const lost = [
    "gone.md",
    "bun run gone",
    "bun run db:gone",
    "scripts/gone.ts",
    "apps/api/gone",
    "gone.tsx",
    "scripts/gone-*.ts",
  ];
  expect(problemsIn({ [PAGE]: skill("restore", text) })).toStrictEqual(
    lost.map(
      (name) =>
        `${PAGE}: This project has no ${name}. Correct the name or delete it.`,
    ),
  );
});
