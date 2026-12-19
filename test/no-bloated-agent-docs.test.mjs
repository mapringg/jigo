import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only } from "./lint.mjs";

const code = "export const a = 1;\n";
const SKILL = "---\nname: deploy\ndescription: Deploy the app. Use when asked to deploy.\n---\n\n# Deploy\n";

function findings(t, files) {
  return only(lint(t, { "src/index.ts": code, ...files }), "no-bloated-agent-docs")
    .map((item) => item.message)
    .sort();
}

const budget = (rel, bytes, limit) =>
  `${rel}: It is ${bytes} bytes, over the ${limit}-byte budget. Cut what lint, types or tests already enforce and keep the judgment calls.`;

test("agent docs within budget that register and get linked pass", (t) => {
  deepEqual(
    findings(t, {
      "AGENTS.md": "# AGENTS.md\n\n## Rules\n\n- Group members share cache keys.\n",
      "apps/web/CLAUDE.md": "@AGENTS.md\n",
      ".claude/skills/deploy/SKILL.md": `${SKILL}\nSee [rollback](<references/rollback steps.md>), [notes][n] and\n[later]: when done.\n\n[later]: references/later.md\n\n[n]: ./references/notes.md\n`,
      ".claude/skills/deploy/references/rollback steps.md": "# Rollback\n",
      ".claude/skills/deploy/references/notes.md": "# Notes\n",
      ".claude/skills/deploy/references/later.md": "# Later\n",
      ".claude/skills/plan/SKILL.md":
        "---\nname: plan # the planner\ndescription: Plan work. Use when asked to plan.\n---\n",
      "vendor/pack/skills/big/SKILL.md": "x".repeat(9000),
    }),
    [],
  );
});

test("agent docs over their byte budget fail, without generated blocks", (t) => {
  const generated = `<!-- BEGIN:nextjs-agent-rules -->\n\`\`\`\n${"y".repeat(5000)}\n\`\`\`\n<!-- END:nextjs-agent-rules -->\n`;
  deepEqual(
    findings(t, {
      "AGENTS.md": `# AGENTS.md\n${"x".repeat(1000)}\n`,
      "apps/web/AGENTS.md": `# AGENTS.md\n\n${generated}`,
      ".claude/skills/deploy/SKILL.md": `${SKILL}${"z".repeat(6000)}\n`,
    }),
    [budget("AGENTS.md", 1013, 1000), budget(".claude/skills/deploy/SKILL.md", 6087, 6000)].sort(),
  );
});

test("a skill without its own name and a description never loads", (t) => {
  const message = (rel, name) =>
    `${rel}: Agents never load this skill because its frontmatter lacks name: ${name} or a description. Start it with --- and those two fields.`;
  deepEqual(
    findings(t, {
      ".claude/skills/deploy/SKILL.md": "# Deploy\n",
      ".claude/skills/ship/SKILL.md": "---\nname: deploy\ndescription: Ship it.\n---\n",
      ".agents/skills/plan/SKILL.md": "---\nname: plan\ndescription:\nlicense: MIT\n---\n",
    }),
    [
      message(".agents/skills/plan/SKILL.md", "plan"),
      message(".claude/skills/deploy/SKILL.md", "deploy"),
      message(".claude/skills/ship/SKILL.md", "ship"),
    ],
  );
});

test("a skill file that nothing in the skill links to is dead", (t) => {
  deepEqual(
    findings(t, {
      ".claude/skills/deploy/references/old.md": "# Old\n",
      ".claude/skills/deploy/references/unused.md": "# Unused\n",
      ".claude/skills/deploy/SKILL.md": `${SKILL}\n[u]: references/unused.md\n`,
    }),
    [
      ".claude/skills/deploy/references/old.md: No file in its skill links to it, so agents never open it. Link it from SKILL.md or delete it.",
      ".claude/skills/deploy/references/unused.md: No file in its skill links to it, so agents never open it. Link it from SKILL.md or delete it.",
    ],
  );
});

test("prose that restates an enforced Ratchet check fails, code blocks and other commands pass", (t) => {
  const restated = (rel, line, id) =>
    `${rel}: Line ${line} restates the Ratchet check ${id}, which already enforces it. Delete the line and keep only what no check enforces.`;
  deepEqual(
    findings(t, {
      "package.json": JSON.stringify({ scripts: { lint: "oxlint", test: "vitest" } }),
      ".ratchet/checks.yaml": [
        "ratchet: 1",
        "checks:",
        "  - id: no-prod-db",
        "    kind: action",
        '    from: { source: "AGENTS.md", quote: "Never connect to the production database." }',
        "    level: enforce",
        "  - id: no-draft",
        "    kind: action",
        '    from: { source: "AGENTS.md", quote: "Open pull requests as drafts" }',
        "    level: warn",
        "",
      ].join("\n"),
      "AGENTS.md": [
        "# AGENTS.md",
        "",
        "## Rules",
        "",
        "- Run `pnpm lint` after your last edit.",
        "- Never connect to the production database",
        "- Open pull requests as drafts.",
        "- Run `pnpm lint:fix` to apply fixes.",
        "- For one file, run pnpm test -- --grep login.",
        "- Run pnpm test src/login.test.ts for the login flow.",
        "- Run pnpm lint . before a release.",
        "- Then run pnpm test.",
        "- `pnpm lint --fix` applies the safe fixes.",
        "",
        "```sh",
        "pnpm test",
        "```",
        "",
      ].join("\n"),
      ".claude/skills/deploy/SKILL.md": `${SKILL}\nNever force-push a shared branch.\n`,
    }),
    [
      restated(".claude/skills/deploy/SKILL.md", 8, "no-force-push"),
      restated("AGENTS.md", 12, "test-before-done"),
      restated("AGENTS.md", 5, "lint-before-done"),
      restated("AGENTS.md", 6, "no-prod-db"),
    ],
  );
});

test("malformed Ratchet checks are skipped instead of crashing the scan", (t) => {
  for (const checks of [
    "checks: {}\n",
    "checks:\n  - null\n  - { id: x, kind: freshness, level: enforce, require: { commands: [1] } }\n",
  ])
    deepEqual(
      findings(t, { ".ratchet/checks.yaml": checks, "AGENTS.md": "# AGENTS.md\n\n## Rules\n\n- Keep it short.\n" }),
      [],
    );
});
