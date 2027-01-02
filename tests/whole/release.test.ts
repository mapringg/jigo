import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";
import { z } from "zod";

import { tree } from "../tree.ts";

const workflow = z.object({
  jobs: z.object({
    release: z.object({
      needs: z.string(),
      steps: z.array(z.object({ run: z.string().optional() })),
    }),
  }),
});
const NPM = `#!/usr/bin/env bun
const [command, , pair = ""] = process.argv.slice(2);
const now = await Bun.file("package.json").json();
const [name, value] = pair.split("=");
if (command === "pkg") now[name] = value;
await Bun.write(command === "publish" ? "published.json" : "package.json", JSON.stringify(now));
`;

const RELEASE = path.join(
  import.meta.dirname,
  "../../.github/workflows/release.yml",
);

test("a release publishes the commit that its tag names, and only after the checks", () => {
  expect.hasAssertions();
  const { jobs } = workflow.parse(
    Bun.YAML.parse(readFileSync(RELEASE, "utf8")),
  );
  expect(jobs.release.needs).toBe("check");
  const scripts = jobs.release.steps
    .map(({ run = "" }) => run)
    .filter((run) => /tag -a|npm publish/u.test(run));
  const cwd = tree({
    "package.json": '{ "version": "0.0.0" }',
    "bin/npm": NPM,
  });
  chmodSync(path.join(cwd, "bin/npm"), 0o755);
  const sh = (script: string) =>
    spawnSync("bash", ["-euo", "pipefail", "-c", script], {
      cwd,
      encoding: "utf8",
      env: {
        PATH: `${cwd}/bin:${process.env.PATH}`,
        HOME: cwd,
        GITHUB_OUTPUT: path.join(cwd, "output.txt"),
      },
    });
  sh(
    "git init -q --bare origin.git; git init -q; git remote add origin ./origin.git; git add package.json; git -c user.name=a -c user.email=a@a.test commit -qm start; git tag v1.2.3",
  );
  const ended = scripts.map((script) => sh(script));
  expect(ended.map(({ status }) => status)).toStrictEqual([0, 0]);
  const tagged = sh("git --git-dir origin.git rev-parse 'v1.2.4^{commit}'");
  expect(
    JSON.parse(readFileSync(path.join(cwd, "published.json"), "utf8")),
  ).toStrictEqual({ version: "1.2.4", gitHead: tagged.stdout.trim() });
});
