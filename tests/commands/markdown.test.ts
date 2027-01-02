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
const readmeOf = (commands: string) =>
  `# Tools\n\nSets up a computer.\n\n## Quick start\n\n\`\`\`sh\n${commands}\n\`\`\`\n`;
const PAGE = ".claude/skills/restore/SKILL.md";
const VERIFY = ".claude/skills/verify-notes";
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

test("a project without an app names its own commands, and keeps its skills in skills/", () => {
  expect.hasAssertions();
  const own = { "package.json": "{}", "install.sh": "" };
  const files = {
    ...own,
    "skills/pr/SKILL.md": skill("pr", "`install.sh`, `bun run app`"),
  };
  expect(
    problemsIn({ ...files, "README.md": readmeOf("./install.sh") }),
  ).toStrictEqual([]);
  expect(
    problemsIn({ ...files, "README.md": readmeOf("a\nb\nc\nd") }),
  ).toHaveLength(1);
});

test("there are only the readme, skills, and the three pages of a verify skill", () => {
  expect.hasAssertions();
  const bad = [
    "AGENTS.md",
    "CLAUDE.md",
    "apps/web/README.md",
    "docs/a.md",
    "notes.mdx",
    "skills/restore/SKILL.md",
    ".claude/skills/other/Skill.md",
    `${VERIFY}/notes.md`,
    `${VERIFY}/references/e2e.md`,
  ];
  const problems = problemsIn({
    [PAGE]: skill("restore"),
    ".claude/skills/restore/references/steps.md": "a",
    [`${VERIFY}/SKILL.md`]: skill("verify-notes", "## Launch\n\n## Drive\n"),
    [`${VERIFY}/deploy.md`]: "a",
    [`${VERIFY}/evals.md`]: "a",
    ...Object.fromEntries(bad.map((file) => [file, "a"])),
  });
  expect(problems.map((problem) => problem.split(":")[0])).toStrictEqual(
    bad.toSorted(),
  );
});

test.each([
  ["another name", skill("other")],
  ["no description", "---\nname: restore\n---\n"],
  ["nothing at the start", "# Restore\n"],
])("refuses a skill with %s", (_name, text) => {
  expect.hasAssertions();
  expect(problemsIn({ [PAGE]: text })).toHaveLength(1);
});

test.each([
  ["Launch Drive", 0],
  ["Launch Drive Traps", 0],
  ["Launch Drive Cleanup", 1],
  ["Launch,Drive", 1],
  ["Launch Traps", 1],
  ["Drive Launch", 1],
  ["Launch Drive Notes", 1],
])("a verify skill with the headings %s", (parts, count) => {
  expect.hasAssertions();
  const text = parts.replaceAll(/ ?(?<part>[\w,]+)/gu, "## $<part>\n");
  expect(
    problemsIn({ [`${VERIFY}/SKILL.md`]: skill("verify-notes", text) }),
  ).toHaveLength(count);
});

test("the shared verify skill has headings of its own", () => {
  expect.hasAssertions();
  const text = "## Launch\n## Drive\n## Proof\n## Cleanup\n";
  const file = ".claude/skills/verify/SKILL.md";
  expect(problemsIn({ [file]: skill("verify", text) })).toStrictEqual([]);
  expect(
    problemsIn({ [file]: skill("verify", text.replace("## Proof\n", "")) }),
  ).toHaveLength(1);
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

test("a link or a name that is there in another way is no problem, and never hides a lost one", () => {
  expect.hasAssertions();
  const text = `[All](../../../scripts/), [one](a%20b.ts), \`![After](./after.png)\`, \`.codex/skills/restore/SKILL.md\`, \`scripts/own.local.ts\`, \`scripts/made/\` and \`scripts/gone.ts\`.

\`\`\`ts
## Not a heading
routes[name](request);
\`\`\`
`;
  const files = {
    [PAGE]: skill("restore", text),
    ".claude/skills/restore/a b.ts": "",
    ".gitignore": "*.local.ts\nmade/\n",
    ".codex/skills/a.txt": "",
    "docs/package.json": '{ /* why */ "scripts": {} }',
  };
  const links = [["../../.claude/skills/restore", ".codex/skills/restore"]];
  expect(problemsIn(files, links)).toStrictEqual([
    `${PAGE}: This project has no scripts/gone.ts. Correct the name or delete it.`,
  ]);
});

test("a page that leads nowhere is a problem, not a crash", () => {
  expect.hasAssertions();
  const files = {
    "README.md": "",
    "docs/SKILL.md": "",
    [`${VERIFY}/a.ts`]: "",
    [PAGE]: skill("restore", "[gone](gone.ts)"),
  };
  const gone = ["gone.ts", "gone.md"].map((name) => [
    "gone",
    path.join(path.dirname(PAGE), name),
  ]);
  const evals = `${VERIFY}/evals.md`;
  const problems = problemsIn(files, [...gone, ["gone", evals]]);
  expect(problems.toSorted()).toStrictEqual([
    `${PAGE}: This project has no gone.ts. Correct the name or delete it.`,
    `.claude/skills/restore/gone.md: It is empty or a broken link. Write it or delete it.`,
    `${evals}: It is empty or a broken link. Write it or delete it.`,
    "README.md: It is empty or a broken link. Write it or delete it.",
    expect.stringContaining("docs/SKILL.md: Delete it"),
  ]);
});

test("a long line in a readme takes no time", () => {
  expect.hasAssertions();
  const readme = `# A\n\nB.\n\n## Quick start\n\n\`\`\`sh\n${"a".repeat(3500)}`;
  expect(
    problemsIn({ "package.json": "{}", "README.md": readme }),
  ).toHaveLength(1);
}, 3000);
