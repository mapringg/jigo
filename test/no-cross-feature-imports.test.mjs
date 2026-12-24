import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint, only, examples } from "./lint.mjs";

test("UI features import only themselves, lib and components", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-list.tsx": [
      'import { log } from "#/lib/log.ts";',
      'import { Button } from "#/components/ui/button.ts";',
      'import { taskHref } from "#/features/task/task-params.ts";',
      "export const all = [log, Button, taskHref];",
    ].join("\n"),
    "apps/web/src/features/task/task-board.tsx":
      'import { user } from "#/features/user/user-card.ts";\nexport const all = [user];\n',
  });
  deepEqual(filesWith(result, "no-cross-feature-imports"), ["apps/web/src/features/task/task-board.tsx"]);
});

test("API features import other features' db.ts and schema.ts, routes also service.ts", (t) => {
  const result = lint(t, {
    "apps/api/src/features/tasks/db.ts": [
      'import { users } from "#/features/users/db.ts";',
      'import { userSchema } from "#/features/users/schema.ts";',
      "export const all = [users, userSchema];",
    ].join("\n"),
    "apps/api/src/features/tasks/routes.ts":
      'import { assign } from "#/features/users/service.ts";\nexport const all = [assign];\n',
    "apps/api/src/features/tasks/service.ts":
      'import { routes } from "#/features/users/routes.ts";\nexport const all = [routes];\n',
  });
  deepEqual(filesWith(result, "no-cross-feature-imports"), ["apps/api/src/features/tasks/service.ts"]);
});

test("imports go through #/, never relative paths or @/", (t) => {
  const result = lint(t, {
    "apps/web/src/lib/a.ts": 'import { b } from "#/lib/b.ts";\nexport const a = b;\n',
    "apps/web/src/lib/b.ts": 'import { c } from "./c";\nexport const b = c;\n',
    "apps/web/src/lib/c.ts": 'import { a } from "@/lib/a";\nexport const c = a;\n',
  });
  const files = result.filter((item) => item.rule === "eslint(no-restricted-imports)").map((item) => item.file);
  deepEqual(files.toSorted(), ["apps/web/src/lib/b.ts", "apps/web/src/lib/c.ts"]);
});

test("no-cross-feature-imports fails the bad example and passes the good one", (t) =>
  examples(t, "no-cross-feature-imports", {
    bad: {
      "apps/web/src/features/task/task-board.tsx": `import { UserCard } from "#/features/user/user-card.tsx";
  
  export const taskBoard = [UserCard];
  `,
    },
    good: {
      "apps/web/src/features/task/task-board.tsx": `import { Button } from "#/components/ui/button.tsx";
  import { log } from "#/lib/log.ts";
  
  export const taskBoard = [Button, log];
  `,
    },
  }));

test("tools.ts composes services like routes.ts, and only routes.ts imports it", (t) => {
  const result = lint(t, {
    "apps/api/src/features/tasks/tools.ts":
      'import { assign } from "#/features/users/service.ts";\nexport const all = [assign];\n',
    "apps/api/src/features/mcp/routes.ts":
      'import { tools } from "#/features/tasks/tools.ts";\nexport const all = [tools];\n',
    "apps/api/src/features/mcp/service.ts":
      'import { tools } from "#/features/tasks/tools.ts";\nexport const all = [tools];\n',
    "apps/api/src/features/users/tools.ts":
      'import { all } from "#/features/tasks/tools.ts";\nexport const more = [all];\n',
  });
  deepEqual(filesWith(result, "no-cross-feature-imports"), [
    "apps/api/src/features/mcp/service.ts",
    "apps/api/src/features/users/tools.ts",
  ]);
});

test("no feature and no lib module may import an area's tools.ts", (t) => {
  const code = 'import { tools } from "#/features/tasks/tools.ts";\nexport const all = [tools];\n';
  const result = lint(t, {
    "apps/api/src/lib/uses.ts": code,
    "apps/api/src/features/users/service.ts": code,
    "apps/api/src/app.ts": code,
  });
  deepEqual(filesWith(result, "no-features-in-shared"), ["apps/api/src/lib/uses.ts"]);
  deepEqual(filesWith(result, "no-cross-feature-imports"), ["apps/api/src/features/users/service.ts"]);
});

for (const kind of ["routes", "tools"])
  test(`a ${kind}.test.ts reaches the code only through the endpoint`, (t) => {
    const area = "apps/api/src/features";
    const code = (source, type = "") => `import ${type}{ a } from "${source}";\nexport const all = [a];\n`;
    const own = (file) => (name) => `#/features/${name}/${file}`;
    const cases = {
      routes: [own("routes.ts")],
      tools: [own("tools.ts")],
      service: [own("service.ts")],
      script: [own("service.js")],
      extra: [own("service.extra.ts")],
      db: [own("db")],
      other: [() => "#/features/users/db.ts"],
      relative: [() => "./service.ts"],
      alias: [() => "@/features/alias/db"],
      fixture: [own("tools.fixture.ts")],
      helper: [own("service.test-utils.ts")],
      "helper-tsx": [own("tools.fixture.tsx")],
      "helper-bare": [own("db.fixture")],
      schema: [own("schema.ts")],
      app: [() => "#/app.test-utils.ts"],
      type: [own("service.ts"), "type "],
      "type-tools": [own("tools.ts"), "type "],
      "type-routes": [own("routes.ts"), "type "],
      "type-other": [() => "#/features/users/db.ts", "type "],
      "type-far": [() => "#/features/users/service.ts", "type "],
    };
    const files = Object.entries(cases).map(([name, [source, type]]) => [
      `${area}/${name}/${kind}.test.ts`,
      code(source(name), type),
    ]);
    const result = lint(t, {
      ...Object.fromEntries(files),
      [`${area}/tasks/tools.fixture.ts`]: code("#/features/tasks/service.ts"),
      [`${area}/tasks/routes.fixture.ts`]: code("#/features/tasks/db.ts"),
    });
    const reports = result.filter((item) => item.rule === "eslint(no-restricted-imports)");
    const banned = reports.map((item) => item.file);
    deepEqual(
      reports.find(({ file }) => file === `${area}/service/${kind}.test.ts`).help,
      "Call the route or MCP tool through the app; code that sets up data or runs a background job goes in a *.fixture.ts or *.test-utils.ts (for another area's service, src/app.fixture.ts).",
    );
    deepEqual(
      banned.toSorted(),
      ["alias", "db", "extra", "other", "relative", "routes", "script", "service", "tools"].map(
        (name) => `${area}/${name}/${kind}.test.ts`,
      ),
    );
    deepEqual(
      only(result, "no-cross-feature-imports").map(({ file, message }) => `${file} ${message}`),
      [
        `${area}/type-far/${kind}.test.ts Import from another feature only types from its db.ts, or its schema.ts, and keep helpers that features share beside src/app.ts, such as src/app.test-utils.ts.`,
      ],
    );
  });
