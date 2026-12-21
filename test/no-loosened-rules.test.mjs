import { deepEqual } from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

const code = "export const a = 1;\n";
const extends_ = ["typescript", "web"].map((layer) => join(import.meta.dirname, "..", layer, "oxlint.json"));

function findings(t, files) {
  return only(lint(t, { "apps/web/src/lib/log.ts": code, ...files }), "no-loosened-rules")
    .map((item) => `${item.file} | ${item.message}`)
    .sort();
}

test("design-system allows a rule turned off while upgrading", (t) => {
  deepEqual(
    findings(t, {
      ".oxlintrc.json": JSON.stringify({
        extends: extends_,
        rules: { "shadcn/no-restyle": "off", "eslint/no-console": "error" },
      }),
    }),
    [],
  );
});

test("design-system rejects loosened options, overrides and settings", (t) => {
  deepEqual(
    findings(t, {
      ".oxlintrc.json": JSON.stringify({
        extends: extends_,
        settings: { shadcn: { ui: "@/ds" } },
        rules: { "shadcn/no-restyle": ["error", { allow: ["layout", "spacing"] }] },
        overrides: [{ files: ["src/features/**"], rules: { "shadcn/no-raw-colors": "off" } }],
      }),
    }),
    [
      "apps/web/src/lib/log.ts | .oxlintrc.json: Delete settings.shadcn and import components from #/components/ui as jigo expects.",
      "apps/web/src/lib/log.ts | .oxlintrc.json: Delete the shadcn/no-raw-colors override and fix those files, or change jigo.",
      "apps/web/src/lib/log.ts | .oxlintrc.json: Delete the shadcn/no-restyle setting and fix the code with a variant, size, margin or a new component variant.",
    ],
  );
});

test("no-loosened-rules fails the bad example and passes the good one", (t) =>
  examples(t, "no-loosened-rules", {
    bad: {
      "apps/web/oxlintrc.json": `{ "rules": { "shadcn/no-restyle": ["error", { "allow": ["spacing"] }] } }
  `,
      "apps/web/src/features/task/task-save.tsx": `import { Button } from "#/components/ui/button.tsx";
  
  export function TaskSave() {
    return <Button className="px-8">Save</Button>;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-save.tsx": `import { Button } from "#/components/ui/button.tsx";
  
  export function TaskSave() {
    return <Button size="lg">Save</Button>;
  }
  `,
    },
  }));
