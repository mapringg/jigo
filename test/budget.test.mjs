import { deepEqual } from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { overBudget } from "../core/budget.mjs";
import { tree } from "./tree.mjs";

test("agent instructions over 1000 bytes and top-level skill files over 6000 are reported at any depth", (t) => {
  const root = tree(t, {
    "AGENTS.md": "x".repeat(1001),
    "apps/web/CLAUDE.md": "x".repeat(1000),
    ".claude/skills/deploy/SKILL.md": "x".repeat(6001),
    ".claude/skills/deploy/notes.md": "x".repeat(6001),
    ".claude/skills/deploy/references/steps.md": "x".repeat(6000),
    ".claude/skills/group/nested/SKILL.md": "x".repeat(6001),
    ".claude/skills/guide.md": "x".repeat(6001),
    "vendor/pack/skills/big/SKILL.md": "x".repeat(9000),
    "docs/guide.md": "x".repeat(9000),
    "dist/AGENTS.md": "x".repeat(2000),
    ".gitignore": "dist/\n",
  });
  deepEqual(overBudget(root), [
    ".claude/skills/deploy/SKILL.md: 6001 bytes, over the 6000-byte budget.",
    ".claude/skills/deploy/notes.md: 6001 bytes, over the 6000-byte budget.",
    ".claude/skills/group/nested/SKILL.md: 6001 bytes, over the 6000-byte budget.",
    ".claude/skills/guide.md: 6001 bytes, over the 6000-byte budget.",
    "AGENTS.md: 1001 bytes, over the 1000-byte budget.",
  ]);
});

test("references and data folders load on demand, so a large one is not capped", (t) => {
  const root = tree(t, {
    ".claude/skills/deploy/SKILL.md": "x".repeat(6000),
    ".claude/skills/deploy/references/schema.md": "x".repeat(440_000),
    ".claude/skills/deploy/records/2026/run.md": "x".repeat(20_000),
    ".claude/skills/deploy/data/table.md": "x".repeat(20_000),
  });
  deepEqual(overBudget(root), []);
});

test("generated blocks such as the Next.js agent rules do not count", (t) => {
  const block = `<!-- BEGIN:nextjs-agent-rules -->\n\`\`\`\n${"y".repeat(5000)}\n\`\`\`\n<!-- END:nextjs-agent-rules -->\n`;
  deepEqual(overBudget(tree(t, { "apps/web/AGENTS.md": `# AGENTS.md\n\n${block}` })), []);
});

test("skills jigo installs count even when git ignores them", (t) => {
  const root = tree(t, {
    ".claude/skills/create-verification-skill/SKILL.md": "x".repeat(6001),
    ".claude/skills/create-verification-skill/references/steps.md": "x".repeat(6001),
    ".claude/skills/own/SKILL.md": "x".repeat(6001),
    ".git/info/exclude": "/.claude/skills/create-verification-skill\n",
    ".gitignore": "/.claude/skills/own\n",
  });
  deepEqual(overBudget(root), [
    ".claude/skills/create-verification-skill/SKILL.md: 6001 bytes, over the 6000-byte budget.",
  ]);
});

test("every skill file jigo ships fits the budget", () => {
  deepEqual(overBudget(join(import.meta.dirname, "..")), []);
});
