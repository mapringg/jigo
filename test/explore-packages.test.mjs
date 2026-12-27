import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { explorePackageProblems } from "../core/explore-packages.mjs";
import { tree } from "./tree.mjs";

const json = JSON.stringify;
const HELP =
  "jigo fetches the explore packages when someone explores. See Upgrade in the e2e skill's references/explore.md.";
const CONFIG = { "apps/web/e2e.config.ts": "" };
const ALL = {
  "@agentclientprotocol/claude-agent-acp": "1",
  "@ai-sdk/openai-compatible": "1",
  "@e2e-dev/acp": "1",
  ai: "1",
};
const SDK_LINES = 'overrides:\n  "@anthropic-ai/sdk>@opentelemetry/api": "-"\n';
const LOCK = "  e2e@1.0.0(@ai-sdk/openai-compatible@3.0.0(zod@4.0.0))(ai@7.0.0):\n";

test("explore packages an app no longer needs are named, wherever they are left", (t) => {
  for (const [files, expected] of [
    [{ "package.json": json({ devDependencies: { e2e: "1" } }), "pnpm-lock.yaml": "  e2e@1.0.0:\n" }, []],
    [
      { "package.json": json({ devDependencies: ALL }) },
      ["package.json: Delete @agentclientprotocol/claude-agent-acp, @e2e-dev/acp, @ai-sdk/openai-compatible, ai."],
    ],
    [
      {
        "package.json": json({ devDependencies: { ai: "1" } }),
        "apps/api/package.json": json({ dependencies: { ai: "1" } }),
        "apps/api/src/ai.ts": 'import { generateText } from "ai";\n',
        "apps/web/package.json": json({ dependencies: { ai: "1" } }),
        "apps/web/src/tab.ts": 'export const tab = "ai";\n',
      },
      ["apps/web/package.json: Delete ai.", "package.json: Delete ai."],
    ],
    [
      { "knip.config.ts": 'export default { ignoreDependencies: ["@e2e-dev/acp"] };\n' },
      ["knip.config.ts: Delete @e2e-dev/acp."],
    ],
    [{ "pnpm-workspace.yaml": SDK_LINES }, ["pnpm-workspace.yaml: Delete @anthropic-ai/sdk>@opentelemetry/api."]],
    [{ "pnpm-workspace.yaml": SDK_LINES, "package.json": json({ dependencies: { "@anthropic-ai/sdk": "1" } }) }, []],
    [{ "pnpm-lock.yaml": LOCK }, ["pnpm-lock.yaml: Delete @ai-sdk/openai-compatible, which pnpm keeps for e2e."]],
    [
      {
        "pnpm-lock.yaml": LOCK,
        "package.json": json({ dependencies: { "@ai-sdk/openai-compatible": "3" } }),
        "scripts/ask.mjs": 'const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");\n',
      },
      [],
    ],
  ])
    deepEqual(
      explorePackageProblems(tree(t, { ...CONFIG, ...files })),
      expected.map((problem) => `${problem} ${HELP}`),
      json(files),
    );
  deepEqual(explorePackageProblems(tree(t, { "package.json": json({ devDependencies: ALL }) })), []);
});
