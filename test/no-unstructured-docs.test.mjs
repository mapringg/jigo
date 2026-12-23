import { deepEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

const code = "export const a = 1;\n";
const base = {
  "apps/web/src/app/page.tsx": code,
  "apps/web/src/lib/log.ts": code,
};

function findings(t, files) {
  return only(lint(t, { ...base, ...files }), "no-unstructured-docs")
    .map((item) => item.message)
    .sort();
}

const GOOD = `# Repo

Follow the standard.

## Rules

- Commits are one subject line. See [web](apps/web/AGENTS.md#decisions).
- Callbacks end in \`/api/auth/callback\`; the dev shell is \`/dev/shm\`.

## Decisions

- Group members share cache keys (owner, 2026-10-02).

## Operations

- Sidecar Chrome listens on \`127.0.0.1:9222\`.
`;

const WEB = `# Web

## Decisions

- A Server Component can't set a cookie.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

Read \`node_modules/next/dist/docs/\` for 16.4.5.

<!-- END:nextjs-agent-rules -->
`;

test("agent-docs accepts the shared shape and generated blocks", (t) => {
  deepEqual(findings(t, { "AGENTS.md": GOOD, "apps/web/AGENTS.md": WEB }), []);
});

test("agent-docs wants one title and known sections in order", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md": "Intro\n\n# A\n\n## Decisions\n\n## Rules\n\n## Layout\n\n### Deep\n\n# B\n",
    }),
    [
      "AGENTS.md: Keep one # title; make the others ## sections.",
      "AGENTS.md: Put each section once, in the order Rules, Words, Copy, Decisions, Traps, Operations, Sources.",
      "AGENTS.md: Rename the section Layout to one of Rules, Words, Copy, Decisions, Traps, Operations, Sources.",
      "AGENTS.md: Start with one # title naming the app or repo.",
      "AGENTS.md: Use only ## sections; fold deeper headings into bullets.",
    ],
  );
});

test("agent-docs caps the length", (t) => {
  deepEqual(findings(t, { "AGENTS.md": `# A\n\n## Rules\n\n${"- x\n".repeat(60)}` }), [
    "AGENTS.md: Cut it to 50 lines; keep only what the code and lint cannot tell an agent.",
  ]);
});

test("agent-docs rejects file paths and versions", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md":
        "# A\n\n## Rules\n\n- Use `src/lib/env.ts` and `lib/query.ts`, see [x](apps/web/src/app/page.tsx).\n- Pin v1.2.3.\n",
    }),
    [
      "AGENTS.md: Drop v1.2.3; the lockfile and manifests already pin versions.",
      "AGENTS.md: Name what src/lib/env.ts, lib/query.ts, apps/web/src/app/page.tsx is instead of where it lives; paths go stale when files move.",
    ],
  );
});

test("agent-docs checks relative Markdown links in every Markdown file", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md": GOOD,
      "apps/web/AGENTS.md": WEB,
      "docs/guide.md":
        "[a](../AGENTS.md#rules) [b](../AGENTS.md#gone) [c](missing.md) [d](https://x.dev/y) [e](#top)\n",
    }),
    [
      "docs/guide.md: Fix the link to #top; docs/guide.md has no heading #top.",
      "docs/guide.md: Fix the link to ../AGENTS.md#gone; AGENTS.md has no heading #gone.",
      "docs/guide.md: Fix the link to missing.md; docs/missing.md does not exist.",
    ],
  );
});

test("agent-docs leaves fenced and generated blocks out of the length, paths and versions", (t) => {
  const fenced = `# A\n\n## Rules\n\n~~~~\n${"v1.2.3 [x](missing.md)\n".repeat(60)}~~~\n~~~~\n\n\`\`\`\n${"- x\n".repeat(60)}\`\`\`\n\n<!-- BEGIN:tool -->\n${"- y\n".repeat(60)}<!-- END:tool -->\n\n- Last line.\n`;
  deepEqual(findings(t, { "AGENTS.md": fenced }), []);
});

test("agent-docs reads link destinations the way Markdown does", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md": GOOD,
      "apps/web/AGENTS.md": WEB,
      "some file.md": "# Hello ###\n\n## Hello\n\n# Use [foo](https://example.com)\n",
      "docs/ok.md": [
        "[a](../some%20file.md#hello) [b](<../some file.md#hello-1>) [c](../some%20file.md?plain=1#use-foo)",
        "[d](../apps/web/AGENTS.md#this-is-not-the-nextjs-you-know) `[e](missing.md)` [f][ref]",
        "",
        "[ref]: ../AGENTS.md#rules",
      ].join("\n"),
      "docs/bad.md": '[a](missing.md "Title")\n\n[b][gone]\n\n[gone]: ../nowhere.md\n',
    }),
    [
      "docs/bad.md: Fix the link to ../nowhere.md; nowhere.md does not exist.",
      "docs/bad.md: Fix the link to missing.md; docs/missing.md does not exist.",
    ],
  );
});

test("agent-docs tells repository paths from endpoints and repository names", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md":
        "# A\n\n## Rules\n\n- Serve `/api/schema.json` and `/dev/shm`; read `owner/repo` on GitHub.\n- Avoid `.github/workflows/` and `node_modules/next/dist/docs/` and `pnpm exec vitest run #/lib/env.ts`.\n",
    }),
    [
      "AGENTS.md: Name what .github/workflows/, node_modules/next/dist/docs/, #/lib/env.ts is instead of where it lives; paths go stale when files move.",
    ],
  );
});

test("agent-docs handles inline fences, multiline code spans and colliding anchors", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md": GOOD,
      "apps/web/AGENTS.md": WEB,
      "notes.md": [
        "# Foo",
        "# Foo",
        "# Foo-1",
        "# Foo",
        "# Use [foo][ref]",
        "# Use [foo [bar]](https://example.com)",
        "",
        "[ref]: https://example.com",
        "",
        "[a](#foo-1-1) [b](#foo-2) [c](#use-foo) [d](#use-foo-bar)",
        "",
        "Some `",
        "[x](missing.md)",
        "` code.",
        "",
        "```inline code```",
        "[y](gone.md)",
      ].join("\n"),
    }),
    ["notes.md: Fix the link to gone.md; gone.md does not exist."],
  );
});

const skillRoot = "node_modules/@mapringg/jigo/.claude/skills";
const prSkill = `${skillRoot}/pr/SKILL.md`;
const captureSkill = `${skillRoot}/capture/SKILL.md`;
const jigoInstall = {
  "node_modules/@mapringg/jigo/package.json": '{"name":"@mapringg/jigo"}',
  [prSkill]: "# Pull request writing\n",
  [captureSkill]: "# Capture\n",
};
const skillLinks = `# Adopter

## Sources

- Use the [pr](${prSkill}) skill when writing a pull request.
- Use the [capture](${captureSkill}) skill when preparing pull request evidence.
`;
const missingSkills = [
  `AGENTS.md: Add [capture](${captureSkill}) under ## Sources for preparing pull request evidence.`,
  `AGENTS.md: Add [pr](${prSkill}) under ## Sources for writing pull requests.`,
];

test("adopters with no root agent instructions are told where to add the jigo skills", (t) => {
  deepEqual(findings(t, jigoInstall), missingSkills);
});

test("adopters put the skill references in agent instructions even when README links to them", (t) => {
  const readme = `${README}\nUse the [pr](${prSkill}) and [capture](${captureSkill}) skills.\n`;
  deepEqual(findings(t, { ...jigoInstall, "AGENTS.md": "# Adopter\n", "README.md": readme }), missingSkills);
});

test("adopters link the installed skills without local copies", (t) => {
  deepEqual(findings(t, { ...jigoInstall, "AGENTS.md": skillLinks }), []);
  deepEqual(
    findings(t, {
      ...jigoInstall,
      "AGENTS.md": skillLinks,
      ".claude/skills/pr/SKILL.md": "# Old PR writing\n",
      ".claude/skills/capture/SKILL.md": "# Old Capture\n",
    }),
    [
      ".claude/skills/capture/SKILL.md: Remove the local copy and use the installed jigo skill linked in AGENTS.md.",
      ".claude/skills/pr/SKILL.md: Remove the local copy and use the installed jigo skill linked in AGENTS.md.",
    ],
  );
});

test("adopters may link the shared skills into the installed jigo package", (t) => {
  deepEqual(
    findings(t, {
      ...jigoInstall,
      "AGENTS.md": skillLinks,
      ".claude/skills/capture": { link: "../../node_modules/@mapringg/jigo/.claude/skills/capture" },
      ".claude/skills/pr": { link: "../../stale/pr" },
      "stale/pr/SKILL.md": "# Old PR writing\n",
    }),
    [".claude/skills/pr/SKILL.md: Remove the local copy and use the installed jigo skill linked in AGENTS.md."],
  );
});

const README = `# Shop

Runs the shop's website, admin and API in one workspace.

## Quick start

\`\`\`sh
mise install
pnpm install
pnpm --filter api demo
pnpm --filter web dev
\`\`\`

Run the last two in separate terminals. Open the [admin](http://localhost:3000/api/admin/login) on a demo shop.

Use mise from the app directory for commands that need environment settings.
`;

test("a README with a title, one sentence, one quick start block and a short note passes in any repo", (t) => {
  deepEqual(findings(t, { "README.md": README }), []);
  deepEqual(only(lint(t, { "src/index.ts": code, "README.md": README }), "no-unstructured-docs"), []);
});

test("a README with more sections, code blocks or words fails", (t) => {
  const long = README.replace(
    "Use mise",
    "Or start both with seed notes:\n\n```sh\npnpm app start\n```\n\nSign in as the seed user to see the notes. Agents drive the app with the verify skill. Use mise",
  );
  deepEqual(findings(t, { "README.md": long }), [
    "README.md: Cut the README to 80 words (currently 84).",
    "README.md: End with at most a short prose note; the README holds only the quick start.",
  ]);
  deepEqual(findings(t, { "README.md": "## Read this\n\nRun the app. Then stop it.\n" }), [
    "README.md: Describe the project in one sentence below its title.",
    "README.md: Follow the description with ## Quick start.",
    "README.md: Put the quick start steps in one code block under ## Quick start.",
    "README.md: Start with a # heading naming the project.",
  ]);
});

test("jigo's own README, AGENTS.md and skills pass", (t) => {
  const own = (path) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const files = [
    "README.md",
    "AGENTS.md",
    ".claude/skills/capture/SKILL.md",
    ".claude/skills/parity/SKILL.md",
    ".claude/skills/parity/references/end.md",
    ".claude/skills/parity/references/read.md",
    ".claude/skills/verify/LICENSE",
    ".claude/skills/verify/SKILL.md",
    ".claude/skills/verify/references/create.md",
    ".claude/skills/verify/references/maintain.md",
    ".claude/skills/verify/references/shape.md",
    ".claude/skills/pr/SKILL.md",
    ".ratchet/checks.yaml",
    "typescript/oxlint.json",
    "typescript/oxfmt.json",
    "typescript/tsconfig.json",
    "typescript/knip.json",
    "core/pr.mjs",
  ];
  deepEqual(findings(t, Object.fromEntries(files.map((path) => [path, own(path)]))), []);
});

test("app and skill READMEs are left alone", (t) => {
  const long = "Extended reference.\n".repeat(80);
  deepEqual(findings(t, { ".claude/skills/verify/README.md": long, "packages/tokens/README.md": long }), []);
});

test("agent-docs wants skill links named after the skill", (t) => {
  deepEqual(
    findings(t, {
      ".claude/skills/release-notes/SKILL.md": "# Release notes\n",
      "AGENTS.md":
        "# A\n\n## Sources\n\n- Use the [release-notes](.claude/skills/release-notes/SKILL.md) skill before a release.\n- Follow the [release notes skill](.claude/skills/release-notes/SKILL.md#top) first.\n",
    }).filter((message) => message.includes("Rename")),
    [
      'AGENTS.md: Rename the link [release notes skill] to [release-notes], the skill\'s own name; write "Use the [release-notes](…) skill when …".',
    ],
  );
});

test("no-unstructured-docs fails the bad example and passes the good one", (t) =>
  examples(t, "no-unstructured-docs", {
    bad: {
      "AGENTS.md": `Remember that group members share cache keys.
  
  ## Notes
  
  ### Commits
  
  - Keep the commits small.
  `,
      "src/index.ts": `export const ready = true;
  `,
    },
    good: {
      "AGENTS.md": `# AGENTS.md
  
  ## Rules
  
  - Group members share cache keys, so never put a user id in one.
  `,
      "apps/web/AGENTS.md": `# AGENTS.md
  
  <!-- BEGIN:nextjs-agent-rules -->
  
  ## This is NOT the Next.js you know
  
  Read the bundled docs before writing any code.
  
  <!-- END:nextjs-agent-rules -->
  `,
      "src/index.ts": `export const ready = true;
  `,
    },
  }));
