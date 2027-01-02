import nodePath from "node:path";

import { expect, test } from "vitest";

import { filesIn, inOrder, inRepo, layoutProblems, repo } from "./repo.ts";

test("comments are refused in styles, markup, SQL and settings, and strings are not comments", async () => {
  expect.hasAssertions();
  const bad = {
    "apps/web/src/globals.css": "a { color: red; } /* why */\n",
    "apps/web/index.html": "<p>a</p><!-- why -->\n",
    "apps/marketing/src/pages/a.astro": "<p>a</p>\n{/* why */}\n",
    "apps/api/migrations/0001.sql": "SELECT 1; -- why\n",
    ".github/workflows/ci.yml": "jobs:\n  # why\n  a: 1\n",
    "mise.toml": "# why\n",
  };
  const good = {
    "apps/liff/src/globals.css":
      '@source "../**/*.tsx";\na { content: "it\\"s /*"; }\n',
    "apps/api/migrations/0002.sql":
      "INSERT INTO a VALUES ('it''s -- fine');\n--> statement-breakpoint\n",
    ".github/workflows/deploy.yml":
      "uses: a/b@0123abc # v1.2.3\nrun: |\n  #!/bin/sh\n",
  };
  const problems = await inRepo({}, async () => {
    await Promise.all(
      Object.entries({ ...bad, ...good }).map(async ([file, text]) =>
        Bun.write(file, text),
      ),
    );
    return layoutProblems();
  });
  const found = problems.filter((problem) =>
    problem.includes("Delete the comments"),
  );
  expect(filesIn(found)).toStrictEqual(inOrder(Object.keys(bad)));
});

test("refuses every comment, and repairs those that no tool can read", async () => {
  expect.hasAssertions();
  const script = `#!/usr/bin/env bun
/*! Licence */
// One line
/** JSDoc */
function first() {
  return /* two
  lines */ 1;
}
const second = 1; // Behind code
// @ts-expect-error
const third: string = 1;
const text = "// not a comment";
const kept = /* #__PURE__ */ first();
/* v8 ignore next */
const last = () => {
  return /* old\u2028break */ 2;
};
`;
  const cwd = await repo({
    "scripts/a.ts": script,
    "scripts/b.gen.ts": "// generated\n",
    "scripts/c.d.ts": "// generated\n",
  });
  const run = async (...args: string[]) =>
    Bun.$`${process.execPath} lint -f unix ${args}`.cwd(cwd).nothrow().text();
  const found = await run();
  expect(found.match(/Delete the comment/gu)).toHaveLength(9);
  const left = await run("--fix");
  expect(left.match(/Delete the comment/gu)).toHaveLength(4);
  const fixed = await Bun.file(nodePath.join(cwd, "scripts/a.ts")).text();
  expect(fixed.replaceAll(/\s*\n\s*/gu, "\n")).toBe(`#!/usr/bin/env bun
/*! Licence */
function first() {
return
1;
}
const second = 1;
// @ts-expect-error
const third: string = 1;
const text = "// not a comment";
const kept = /* #__PURE__ */ first();
/* v8 ignore next */
const last = () => {
return
2;
};
`);
});
