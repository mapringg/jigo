import { deepEqual, equal, match } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { stepsIn } from "../core/steps.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const JIGO = join(import.meta.dirname, "../bin/jigo");
const FLOW = ".claude/skills/verify-shop/features/web/pay.md";
const PAY = `# Pay

## Sub-features

- Not a step.

## Driving it

By hand:

<!-- 1. Old step. -->

1. Press \`Pay\`,
   then wait.

   \`\`\`sh
   # a comment
   \`\`\`
2. Read the row:

\`\`\`sh
sql "select 1"
\`\`\`

### Phone
Scroll down.
### Tablet
Turn it.

- **Narrow.** Set 390.
  1. Tap it.
- Press:

Reload the page.

## Gotchas

- Not a step either.
`;

test("every item and paragraph under Driving it is one step", () => {
  deepEqual(stepsIn(PAY), [
    "1. Press `Pay`, then wait. ```sh # a comment ```",
    '2. Read the row: ```sh sql "select 1" ```',
    "Scroll down.",
    "Turn it.",
    "- **Narrow.** Set 390.",
    "1. Tap it.",
    "- Press:",
    "Reload the page.",
  ]);
  deepEqual(stepsIn("# Card\n\nType the card.\n", true), ["Type the card."]);
});

test("jigo steps fails until each step has its own evidence or a reason", (t) => {
  const step = "## Driving it\n\n1. Open it.\n2. Pay.\n";
  const root = tree(t, { [FLOW]: step, "out/a.txt": "a", "out/empty.txt": "" });
  symlinkSync("a.txt", join(root, "out/link.txt"));
  linkSync(join(root, "out/a.txt"), join(root, "out/hard.txt"));
  initRepo(root);
  const record = join(root, "out/steps.json");
  const run = (changes) => {
    if (changes) {
      const entries = JSON.parse(readFileSync(record, "utf8"));
      writeFileSync(record, JSON.stringify(entries.map((entry, at) => ({ ...entry, ...changes[at] }))));
    }
    return spawnSync(JIGO, ["steps", "out"], { cwd: root, encoding: "utf8" });
  };
  match(run().stdout, /pay\.md: "1\. Open it\." is not driven yet[^]+0 driven, 0 not driven, 2 open/);
  for (const [changes, message] of [
    [[{ evidence: "a.txt" }, { evidence: "./a.txt" }], /shares \.\/a\.txt with another step/],
    [[{}, { evidence: "hard.txt" }], /shares hard\.txt with another step/],
    [[{}, { evidence: "link.txt" }], /no file of its own/],
    [[{}, { evidence: "gone.txt" }], /no file of its own/],
    [[{}, { evidence: "empty.txt" }], /which is empty/],
    [[{}, { evidence: "steps.json" }], /no file of its own/],
    [[{}, { evidence: "../README.md" }], /inside the folder/],
    [[{}, { evidence: "a.txt", skipped: "x" }], /keep one/],
    [[{}, { evidence: undefined, skipped: " " }], /needs the reason/],
  ]) {
    const result = run(changes);
    equal(result.status, 1);
    match(result.stdout, message);
  }
  const done = run([{}, { skipped: "No card reader." }]);
  equal(done.status, 0);
  match(done.stdout, /"2\. Pay\." was not driven: No card reader\.\n1 driven, 1 not driven, 0 open/);
  writeFileSync(join(root, FLOW), step.replace("Open it", "Open the page"));
  match(run().stdout, /"1\. Open the page\." is not driven yet/);
  mkdirSync(join(root, ".claude/skills/verify-shop/features/web/pay"));
  writeFileSync(join(root, ".claude/skills/verify-shop/features/web/pay/card.md"), "Type the card.\n");
  writeFileSync(join(root, ".gitignore"), "pay/\n");
  match(run().stdout, /"Type the card\." is not driven yet/);
  equal(spawnSync(JIGO, ["steps", "gone"], { cwd: root }).status, 2);
});
