import { deepEqual, match } from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { verifySkillProblems } from "../core/verify.mjs";
import { tree } from "./tree.mjs";

const SKILL = `---
name: verify-shop
description: "Prove a shop change works."
---

# Verify the shop

Follow the shared [verify](../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md) skill.

## Launch

Run \`node .claude/skills/verify-shop/scripts/app.mjs up\`. See [launch](references/launch.md).

## Doctor

Run \`node .claude/skills/verify-shop/scripts/app.mjs doctor\`.

## Drive

Read the [feature map](features/index.md).

## Evidence

Save under \`artifactDir\`.

## Cleanup

Run \`node .claude/skills/verify-shop/scripts/app.mjs down\`.
`;

const FEATURE = `# Checkout

A shopper pays for the cart.

## Pages

- \`/\`

## Sub-features

- \`pay\` pays.

## How to get to it

- Press \`Checkout\`.

## Driving it

- **Pay.** Press \`Pay\`. See [steps](checkout/card.md).

## Gotchas

- None.
`;

function shop(t, files = {}) {
  const root = tree(t, {
    ".claude/skills/verify-shop/SKILL.md": SKILL,
    "AGENTS.md": "- Use [verify-shop](.claude/skills/verify-shop/SKILL.md) to prove a change.\n",
    ".claude/skills/verify-shop/scripts/app.mjs": "const commands = { up, status, doctor, down };\n",
    ".claude/skills/verify-shop/scripts/proxy.mjs": 'server.listen(port, "127.0.0.1");\n',
    ".claude/skills/verify-shop/features/index.md": "# Map\n\n- [Checkout](web/checkout.md)\n",
    ".claude/skills/verify-shop/features/web/checkout.md": FEATURE,
    ".claude/skills/verify-shop/features/web/checkout/card.md": "Type the card.\n",
    ".claude/skills/verify-shop/references/launch.md": "Ports.\n",
    ...files,
  });
  chmodSync(join(root, ".claude/skills/verify-shop/scripts/app.mjs"), 0o755);
  for (const host of [".codex", ".gemini"]) {
    mkdirSync(join(root, host, "skills"), { recursive: true });
    symlinkSync("../../.claude/skills/verify-shop", join(root, host, "skills", "verify-shop"));
  }
  return root;
}

test("a verify skill in the shared shape passes", (t) => {
  deepEqual(verifySkillProblems(shop(t)), []);
  deepEqual(verifySkillProblems(tree(t, { "README.md": "x" })), []);
});

test("references and scripts keep shared names, and the project's own files go in project/", (t) => {
  const dir = ".claude/skills/verify-shop";
  const own = {
    [`${dir}/references/launch.md`]: 'See [refunds](project/refunds.md "Refunds").\n',
    ".gitignore": ".DS_Store\n*.log\n*.local.md\n",
    "fixtures/package.json": "{ verify-shop",
    [`${dir}/references/.DS_Store`]: "x",
    [`${dir}/scripts/logs/run.log`]: "x",
    [`${dir}/scripts/project/run.log`]: "x",
    [`${dir}/references/project/refunds.md`]: "![Flow](flow.png) Run `scripts/project/refund.mjs`.\n",
    [`${dir}/references/project/flow.png`]: "x",
    [`${dir}/scripts/app.mjs`]: 'import "./project/stores.mjs";\nconst commands = { up, status, doctor, down };\n',
    [`${dir}/scripts/project/stores.mjs`]: 'readFileSync(new URL("stores.json", import.meta.url));\n',
    [`${dir}/scripts/project/stores.json`]: "{}\n",
    [`${dir}/scripts/project/refund.mjs`]: "",
    [`${dir}/scripts/project/scroll.mjs`]: "",
    "package.json": `{ "scripts": { "scroll": "node ${dir}/scripts/project/scroll.mjs" } }\n`,
  };
  deepEqual(verifySkillProblems(shop(t, own)), []);
  const topics = "api-tests.md, decisions.md, driving.md, e2e.md, environment.md, evals.md, launch.md";
  const root = shop(t, {
    ...own,
    [`${dir}/references/launch.md`]:
      "See [refunds](project/refunds.md), [launcher](launcher.md) and [more](more/a.md).\n",
    [`${dir}/references/launcher.md`]: "Start.\n",
    [`${dir}/references/more/a.md`]: "More.\n",
    [`${dir}/references/evals.md`]: "See [island](project/island.md).\n",
    [`${dir}/references/project/island.md`]: "See [evals](../evals.md).\n",
    [`${dir}/scripts/refund.mjs`]: "",
    [`${dir}/scripts/lib/a.mjs`]: 'import "../refund.mjs";\n',
    [`${dir}/references/project/n.local.md`]: "Run `one.mjs`.\n",
    [`${dir}/scripts/project/one.mjs`]: 'import "./two.mjs";\n',
    [`${dir}/scripts/project/two.mjs`]: 'import "./one.mjs";\n',
    "knip.config.ts": `export default { entry: ["${dir}/scripts/project/one.mjs"] };\n`,
    "package.json": JSON.stringify({
      scripts: { scroll: `node ${dir}/scripts/project/scroll.mjs` },
      knip: { entry: [`${dir}/scripts/project/two.mjs`] },
    }),
    "scripts/one.mjs": 'import "./two.mjs";\n',
  });
  const move = "Move it to scripts/project/; only app.mjs and proxy.mjs sit directly in scripts/.";
  const name = `Move it to references/project/, or name it after the shared topic it covers: ${topics}.`;
  const link = "Link it from SKILL.md or from a file SKILL.md leads to, or delete it.";
  const use =
    "Delete it, or name it, with its extension, where it is used: the skill's text, a used script, or a file such as package.json or a workflow that also names verify-shop. A knip entry does not count.";
  deepEqual(verifySkillProblems(root).toSorted(), [
    `${dir}/references/evals.md: ${link}`,
    `${dir}/references/launcher.md: ${name}`,
    `${dir}/references/more: ${name}`,
    `${dir}/references/project/island.md: ${link}`,
    `${dir}/scripts/lib/a.mjs: ${use}`,
    `${dir}/scripts/lib: ${move}`,
    `${dir}/scripts/project/one.mjs: ${use}`,
    `${dir}/scripts/project/two.mjs: ${use}`,
    `${dir}/scripts/refund.mjs: ${move}`,
  ]);
});

test("a hollow or unlinked verify skill is reported", (t) => {
  const dir = ".claude/skills/verify-shop";
  const root = shop(t, {
    "AGENTS.md": "Use verify-shop.\n",
    [`${dir}/SKILL.md`]: SKILL.replace(/^---[^]*?---\n/, "").replace("Save under `artifactDir`.", "### Files\n"),
    [`${dir}/scripts/app.mjs`]: 'console.log("Usage: app.mjs up|status|doctor|down");\n',
    [`${dir}/scripts/proxy.mjs`]: 'console.log("Cannot listen");\n',
    [`${dir}/features/web/checkout.md`]: FEATURE.replace(
      /(?<=## Driving it\n)[^]*(?=\n## Gotchas)/,
      "\n-\n<!-- TODO -->\n```sh\n```\n",
    ),
  });
  deepEqual(verifySkillProblems(root), [
    `${dir}/SKILL.md: Start with frontmatter that has name: verify-shop.`,
    `${dir}/SKILL.md: Say in the frontmatter's description what the skill does and when to use it.`,
    `${dir}/SKILL.md: Write something under ## Evidence.`,
    `${dir}/scripts/app.mjs: Add the missing commands: up, status, doctor, down.`,
    `${dir}/scripts/proxy.mjs: Serve the signed-in origin from here; this script never listens.`,
    `${dir}/features/web/checkout.md: Write something under ## Driving it.`,
    `${dir}/features/web/checkout/card.md: Link this file from features/index.md or from the feature file it belongs to.`,
    `AGENTS.md: Link [verify-shop](${dir}/SKILL.md), and say when to use it, so agents find the skill.`,
  ]);
  const broken = shop(t, { [`${dir}/SKILL.md`]: SKILL.replace(/description: .+/, "description: *gone") });
  match(verifySkillProblems(broken).join(), /Start with frontmatter/);
  const cases = "switch (command) { case `up`: case `status`: case `doctor`: case `down`: }\n";
  deepEqual(verifySkillProblems(shop(t, { [`${dir}/scripts/app.mjs`]: cases })), []);
  for (const head of [
    "name: 'verify-shop'\ndescription: >-\n  Prove it.",
    'description: "Prove it."\nname: verify-shop',
  ])
    deepEqual(
      verifySkillProblems(shop(t, { [`${dir}/SKILL.md`]: SKILL.replace(/(?<=^---\n)[^]*?(?=\n---)/, head) })),
      [],
    );
});

test("a verify skill that drifts from the shared shape is reported", (t) => {
  const root = shop(t, {
    ".claude/skills/verify-shop/SKILL.md": SKILL.replace("## Doctor", "## Health")
      .replace("../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md", "../verify/SKILL.md")
      .replace("scripts/app.mjs up", "scripts/app.mjs update"),
    ".claude/skills/verify-shop/features/index.md":
      "# Map\n\n- [Checkout](web/checkout.md)\n- [Readme](../../../../README.md)\n- [Notes](notes.md)\n- [Bridge](bridge.md)\n",
    ".claude/skills/verify-shop/features/notes.md/x": "",
    "README.md": "[Orphan](.claude/skills/verify-shop/features/web/orphan.md) and [orphan](web/orphan.md)\n",
    ".claude/skills/verify-shop/features/web/checkout.md": FEATURE.replace("## Gotchas", "## Traps"),
    ".claude/skills/verify-shop/features/web/orphan.md": FEATURE,
    ".claude/skills/verify-shop/launch.md": "Ports.\n",
    ".claude/skills/verify-shop/references/launch.md":
      'Run `scripts/app.mjs seed`, then:\n\n```sh\nnode scripts/app.mjs evidence\nnode scripts/app.mjs\tUP\n```\n\nThe scripts/app.mjs file is the launcher. Try `scripts/app.mjs  up:demo`, `node scripts/app.mjs\nreset`, `node scripts/app.mjs "wipe"` or `node scripts/app.mjs up; node scripts/app.mjs down`.\n',
  });
  chmodSync(join(root, ".claude/skills/verify-shop/scripts/app.mjs"), 0o644);
  rmSync(join(root, ".gemini"), { recursive: true });
  symlinkSync("../../../../README.md", join(root, ".claude/skills/verify-shop/features/bridge.md"));
  deepEqual(verifySkillProblems(root), [
    ".claude/skills/verify-shop/SKILL.md: Use exactly ## Launch, ## Doctor, ## Drive, ## Evidence, ## Cleanup, in that order.",
    ".claude/skills/verify-shop/SKILL.md: Link the shared [verify](../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md) skill where jigo installs it; .claude/skills/verify only exists after install.",
    ".claude/skills/verify-shop/SKILL.md: Show how to run `scripts/app.mjs up`.",
    ".claude/skills/verify-shop/scripts/app.mjs: Make the launcher executable.",
    ".claude/skills/verify-shop/SKILL.md: Drop `scripts/app.mjs update`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/references/launch.md: Drop `scripts/app.mjs seed`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/references/launch.md: Drop `scripts/app.mjs up:demo`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/references/launch.md: Drop `scripts/app.mjs reset`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/references/launch.md: Drop `scripts/app.mjs wipe`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/references/launch.md: Drop `scripts/app.mjs evidence`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/references/launch.md: Drop `scripts/app.mjs UP`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/launch.md: Move this into features/, references/ or scripts/.",
    ".claude/skills/verify-shop/features/web/checkout.md: Use exactly ## Pages, ## Sub-features, ## How to get to it, ## Driving it, ## Gotchas, in that order.",
    ".claude/skills/verify-shop/features/web/orphan.md: Link this file from features/index.md or from the feature file it belongs to.",
    ".gemini/skills/verify-shop: Link it to ../../.claude/skills/verify-shop.",
  ]);
});

test("a verify skill without a launcher or feature map is reported", (t) => {
  const root = shop(t, {
    ".claude/skills/verify-shop/SKILL.md": SKILL.replace(/scripts\/app\.mjs down/, "scripts/app.mjs stop").replace(
      "(features/index.md)",
      "(features/map.md)",
    ),
  });
  rmSync(join(root, ".claude/skills/verify-shop/scripts"), { recursive: true });
  rmSync(join(root, ".claude/skills/verify-shop/features/index.md"));
  deepEqual(verifySkillProblems(root), [
    ".claude/skills/verify-shop/SKILL.md: Show how to run `scripts/app.mjs down`.",
    ".claude/skills/verify-shop/scripts/app.mjs: Add the launcher with up, status, doctor and down.",
    ".claude/skills/verify-shop/scripts/proxy.mjs: Serve the signed-in origin from scripts/proxy.mjs.",
    ".claude/skills/verify-shop/SKILL.md: Drop `scripts/app.mjs stop`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/project/.",
    ".claude/skills/verify-shop/features/index.md: Add the feature map index.",
    ".claude/skills/verify-shop/features/web/checkout.md: Link this file from features/index.md or from the feature file it belongs to.",
    ".claude/skills/verify-shop/features/web/checkout/card.md: Link this file from features/index.md or from the feature file it belongs to.",
  ]);
});

test("a feature file outside its app's folder is reported", (t) => {
  const features = ".claude/skills/verify-shop/features";
  const root = shop(t, {
    [`${features}/index.md`]:
      "# Map\n\n- [Checkout](web/checkout.md)\n- [Emails](emails.md)\n- [Lost](web/lost/step.md)\n- [Deep](web/checkout/card/type.md)\n",
    [`${features}/emails.md`]: FEATURE,
    [`${features}/web/lost/step.md`]: "Step.\n",
    [`${features}/web/checkout/card/type.md`]: "Step.\n",
  });
  deepEqual(verifySkillProblems(root).toSorted(), [
    `${features}/emails.md: Move it to features/<app>/<flow>.md, or to references/ when it has no screen to test.`,
    `${features}/web/checkout/card/type.md: Move it to features/<app>/<flow>/<step>.md, the deepest a step file goes.`,
    `${features}/web/lost/step.md: Add ${features}/web/lost.md, the flow this step belongs to, or move the step into its flow's folder.`,
  ]);
});
