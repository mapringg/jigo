import { expect, test } from "vitest";

import { tool } from "../../src/commands/check.ts";
import { outputOf } from "../rules/project.ts";

test("jigo check reports a type error, and a package that only tests use", async () => {
  expect.hasAssertions();
  const output = await outputOf({
    "apps/api/package.json":
      '{ "scripts": { "start": "bun src/server.ts" }, "dependencies": { "hono": "1.0.0", "clsx": "1.0.0" } }',
    "apps/api/src/server.ts": 'export const port: number = "4000";\n',
    "apps/api/src/routes/notes.test.ts": 'import "clsx";\n',
  });
  expect(output).toMatch(/server\.ts:1:\d+: error typescript\(TS2322\)/u);
  const [, unused = "", production = ""] = output.split(/^Unused code.*/mu);
  expect(unused).not.toContain("clsx");
  expect(production).toContain("clsx");
});

test("a tool that crashes has not passed", async () => {
  expect.hasAssertions();
  await expect(
    tool("Lint", ["-e", "process.kill(process.pid, 'SIGKILL')"]),
  ).resolves.toHaveLength(1);
  await expect(tool("Lint", ["-e", "process.exit(2)"])).resolves.toHaveLength(
    1,
  );
  await expect(tool("Lint", ["-e", "1"])).resolves.toStrictEqual([]);
});
