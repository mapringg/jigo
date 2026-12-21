import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint } from "./lint.mjs";

const TYPES = /^typescript\(TS\d+\)$|^typescript\(no-unsafe-/;
const findings = (result) =>
  result.filter((item) => !TYPES.test(item.rule)).map((item) => `${item.file} ${item.rule}: ${item.message}`);

const DOCS = {
  "README.md": "# Shop\n\nSells things online.\n\n## Quick start\n\n```sh\npnpm install\n```\n",
  "AGENTS.md": "# AGENTS.md\n\n## Rules\n\n- Keep handlers small.\n",
};

const VUE_AND_EXPRESS = {
  ...DOCS,
  "apps/web/package.json": JSON.stringify({
    imports: { "#/*": "./src/*" },
    dependencies: { vue: "3.5.0" },
    devDependencies: { vite: "7.0.0" },
  }),
  "apps/web/src/main.ts":
    'import { createApp } from "vue";\n\nimport App from "#/app.vue";\n\ncreateApp(App).mount("#app");\n',
  "apps/web/src/app.vue":
    '<script setup lang="ts">\nimport { ref } from "vue";\n\nimport ItemList from "#/components/item-list.vue";\n\nconst count = ref(0);\n</script>\n\n<template>\n  <ItemList :count="count" />\n</template>\n',
  "apps/web/src/components/item-list.vue":
    '<script setup lang="ts">\ndefineProps<{ count: number }>();\n</script>\n\n<template>\n  <p>{{ count }}</p>\n</template>\n',
  "apps/web/src/composables/use-counter.ts":
    'import { computed, ref } from "vue";\n\nexport function useCounter() {\n  const count = ref(0);\n  const double = computed(() => count.value * 2);\n  return { count, double };\n}\n',
  "apps/api/package.json": JSON.stringify({ imports: { "#/*": "./src/*" }, dependencies: { express: "5.0.0" } }),
  "apps/api/src/server.ts":
    'import express from "express";\n\nimport { items } from "#/routes/items.ts";\n\nconst app = express();\napp.use("/api/items", items);\napp.listen(3000);\n',
  "apps/api/src/routes/items.ts":
    'import { Router } from "express";\n\nexport const items = Router();\n\nitems.get("/", (_req, res) => {\n  res.json([]);\n});\n',
};

test("a Vue and Express monorepo gets no findings from the core layer", (t) => {
  deepEqual(findings(lint(t, VUE_AND_EXPRESS, ["typescript"])), []);
});

test("the stack layers stay quiet in a Vue and Express monorepo even when a repo extends them", (t) => {
  deepEqual(
    findings(lint(t, VUE_AND_EXPRESS)).filter((line) => / jigo\(/.test(line)),
    [],
  );
});

test("a single-package Express repo keeps its own layout", (t) => {
  const files = {
    ...DOCS,
    "package.json": JSON.stringify({ imports: { "#/*": "./src/*" }, dependencies: { express: "5.0.0" } }),
    "src/server.ts": VUE_AND_EXPRESS["apps/api/src/server.ts"],
    "src/routes/items.ts": VUE_AND_EXPRESS["apps/api/src/routes/items.ts"],
    "src/styles.css": "body { margin: 0; }\n",
  };
  deepEqual(findings(lint(t, files, ["typescript"])), []);
});

test("an app's #/ import map moves the source root and the modules that own each ban", (t) => {
  const result = lint(t, {
    "apps/api/package.json": JSON.stringify({
      imports: { "#/lib/env": "./app/config/env.ts", "#/*": "./app/*" },
      dependencies: { hono: "4.0.0" },
    }),
    "apps/api/app/config/env.ts": "export const port = process.env.PORT;\n",
    "apps/api/app/features/notes/db.ts": "export const port = process.env.PORT;\n",
    "apps/api/app/features/notes/routes.ts":
      'import { factory } from "#/factory.ts";\n\nexport const notes = factory.createApp().put("/", (c) => c.json({}, 200));\n',
  });
  deepEqual(
    result
      .filter((item) => ["jigo(no-process-env)", "jigo(no-unknown-methods)"].includes(item.rule))
      .map((item) => `${item.file} ${item.rule}`)
      .toSorted(),
    [
      "apps/api/app/features/notes/db.ts jigo(no-process-env)",
      "apps/api/app/features/notes/routes.ts jigo(no-unknown-methods)",
    ],
  );
});

test("a moved source root and a relocated owner module satisfy the layout and day rules", (t) => {
  const result = lint(t, {
    "apps/api/package.json": JSON.stringify({
      imports: { "#/lib/env": "./app/config/env.ts", "#/lib/format": "./app/config/format.ts", "#/*": "./app/*" },
      dependencies: { hono: "4.0.0" },
    }),
    "apps/api/app/app.ts": "export const app = 1;\n",
    "apps/api/app/lib/log.ts": "export const log = 1;\n",
    "apps/api/app/config/env.ts": "export const port = process.env.PORT;\n",
    "apps/api/app/config/format.ts": "export const day = (time: Date) => time.toISOString().slice(0, 10);\n",
    "apps/api/src/lib/env.ts": "export const port = process.env.PORT;\n",
  });
  deepEqual(
    result
      .filter((item) => item.rule.startsWith("jigo("))
      .map((item) => `${item.file} ${item.rule}`)
      .toSorted(),
    ["apps/api/src/lib/env.ts jigo(no-process-env)", "apps/api/src/lib/env.ts jigo(no-stray-files)"],
  );
});

test("Next route files under a moved source root keep their framework exports", (t) => {
  const result = lint(t, {
    "apps/web/package.json": JSON.stringify({ imports: { "#/*": "./source/*" }, dependencies: { next: "16.0.0" } }),
    "apps/web/source/app/page.tsx":
      'export const metadata = { title: "Home" };\n\nexport default function Page() {\n  return null;\n}\n',
  });
  deepEqual(
    result.filter((item) => ["react(only-export-components)", "import(no-default-export)"].includes(item.rule)),
    [],
  );
});

test("a React Native app without Expo and a single-package Astro site get no layout findings", (t) => {
  deepEqual(
    findings(
      lint(t, {
        "apps/mobile/package.json": JSON.stringify({ dependencies: { "react-native": "0.80.0", react: "19.0.0" } }),
        "apps/mobile/src/app.tsx": 'import { FlatList } from "react-native";\n\nexport const List = FlatList;\n',
      }),
    ).filter((line) => line.includes("jigo(no-stray-files)")),
    [],
  );
  deepEqual(
    findings(
      lint(
        t,
        {
          "package.json": JSON.stringify({ dependencies: { astro: "5.0.0" } }),
          "src/pages/index.astro": "---\nconst title = 1;\n---\n<h1>{title}</h1>\n",
        },
        ["typescript"],
      ),
    ).filter((line) => line.includes("jigo(")),
    [],
  );
});

test("only lib owner modules relocate, and the route exemption stays on route files", (t) => {
  const result = lint(t, {
    "apps/web/package.json": JSON.stringify({
      imports: { "#loading": "./src/app/loading.tsx", "#/*": "./src/*" },
      dependencies: { next: "16.0.0" },
    }),
    "apps/web/src/app/page.tsx": "export default function Page() {\n  return null;\n}\n",
    "apps/web/src/app/loading.tsx": "export default function Loading() {\n  return null;\n}\n",
    "apps/web/src/lib/app/foo.ts": "export default function foo() {\n  return 1;\n}\n",
  });
  deepEqual(
    result
      .filter((item) => ["jigo(no-stray-files)", "import(no-default-export)"].includes(item.rule))
      .map((item) => `${item.file} ${item.rule}`)
      .toSorted(),
    ["apps/web/src/app/loading.tsx jigo(no-stray-files)", "apps/web/src/lib/app/foo.ts import(no-default-export)"],
  );
});

test("conditional imports that point at build output keep the source root and owners", (t) => {
  const result = lint(t, {
    "apps/api/package.json": JSON.stringify({
      imports: {
        "#/lib/env": { types: "./src/lib/env.ts", default: "./dist/lib/env.js" },
        "#/*": { types: "./src/*", default: "./dist/*" },
      },
      dependencies: { hono: "4.0.0" },
    }),
    "apps/api/src/app.ts": "export const app = 1;\n",
    "apps/api/src/lib/env.ts": "export const port = process.env.PORT;\n",
  });
  deepEqual(
    result.filter((item) => item.rule.startsWith("jigo(")).map((item) => `${item.file} ${item.rule}: ${item.message}`),
    [],
  );
});

test("a relocated owner keeps the shared-code rules and cannot land on a route file", (t) => {
  const result = lint(t, {
    "apps/web/package.json": JSON.stringify({
      imports: { "#/lib/validate": "./src/app/loading.tsx", "#/lib/env": "./src/config/env.ts", "#/*": "./src/*" },
      dependencies: { next: "16.0.0", react: "19.0.0" },
    }),
    "apps/web/src/app/page.tsx": "export default function Page() {\n  return null;\n}\n",
    "apps/web/src/app/loading.tsx": "export default function Loading() {\n  return null;\n}\n",
    "apps/web/src/config/env.ts":
      'import { notes } from "#/features/notes/notes-service.ts";\n\nexport const port = [process.env.PORT, notes];\n',
    "apps/web/src/features/notes/notes-service.ts": "export const notes = 1;\n",
    "apps/web/src/lib/log.ts": "export const log = 1;\n",
  });
  deepEqual(
    result
      .filter((item) => ["jigo(no-stray-files)", "jigo(no-features-in-shared)"].includes(item.rule))
      .map((item) => `${item.file} ${item.rule}`)
      .toSorted(),
    ["apps/web/src/app/loading.tsx jigo(no-stray-files)", "apps/web/src/config/env.ts jigo(no-features-in-shared)"],
  );
});

test("a relocated owner and its test keep wildcard owner exemptions and shared-code rules", (t) => {
  const result = lint(t, {
    "apps/web/package.json": JSON.stringify({
      imports: { "#/lib/notifications": "./src/config/notifications.ts", "#/*": "./src/*" },
      dependencies: { next: "16.0.0", react: "19.0.0" },
    }),
    "apps/web/src/app/page.tsx": "export default function Page() {\n  return null;\n}\n",
    "apps/web/src/lib/log.ts": "export const log = 1;\n",
    "apps/web/src/config/notifications.ts":
      'import { useSyncExternalStore } from "react";\n\nexport const useNotes = useSyncExternalStore;\n',
    "apps/web/src/config/notifications.test.ts":
      'import { notes } from "#/features/notes/notes-service.ts";\n\nexport const all = notes;\n',
    "apps/web/src/features/notes/notes-service.ts": "export const notes = 1;\n",
  });
  deepEqual(
    result
      .filter((item) => ["jigo(no-external-store)", "jigo(no-features-in-shared)"].includes(item.rule))
      .map((item) => `${item.file} ${item.rule}`),
    ["apps/web/src/config/notifications.test.ts jigo(no-features-in-shared)"],
  );
});

for (const name of ["notifications.browser.test.ts", "notifications.test.tsx"])
  test(`${name} beside a relocated owner follows the owner`, (t) => {
    const result = lint(t, {
      "apps/web/package.json": JSON.stringify({
        imports: { "#/lib/notifications": "./src/config/notifications.ts", "#/*": "./src/*" },
        dependencies: { next: "16.0.0", react: "19.0.0" },
      }),
      "apps/web/src/app/page.tsx": "export default function Page() {\n  return null;\n}\n",
      "apps/web/src/lib/log.ts": "export const log = 1;\n",
      "apps/web/src/config/notifications.ts": "export const notify = 1;\n",
      [`apps/web/src/config/${name}`]:
        'import { useSyncExternalStore } from "react";\nimport { notes } from "#/features/notes/notes-service.ts";\n\nexport const all = [notes, useSyncExternalStore];\n',
      "apps/web/src/features/notes/notes-service.ts": "export const notes = 1;\n",
    });
    deepEqual(
      result
        .filter((item) =>
          ["jigo(no-stray-files)", "jigo(no-external-store)", "jigo(no-features-in-shared)"].includes(item.rule),
        )
        .map((item) => `${item.file} ${item.rule}`),
      [`apps/web/src/config/${name} jigo(no-features-in-shared)`],
    );
  });
