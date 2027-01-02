import path from "node:path";

import { tree } from "../tree.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");
const BUILT_WITH: Readonly<Record<string, string>> = {
  api: "hono",
  web: "@tanstack/react-start",
  line: "@tanstack/react-router",
  phone: "expo",
  site: "astro",
};
const REPORT =
  /^(?<file>[^\s:]+):(?:\d+:\d+: error jigo\(\w+\):)? (?<message>.+)$/gmu;
const ONE_LINE_EACH = { AGENT: "1" };

const manifestsOf = (files: readonly string[]) =>
  Object.fromEntries(
    files.flatMap((file) => {
      const { app, kind = "" } =
        /^apps\/(?<app>(?<kind>\w+)[^/]*)\//u.exec(file)?.groups ?? {};
      const library = BUILT_WITH[kind];
      return library === undefined
        ? []
        : [
            [
              `apps/${app}/package.json`,
              JSON.stringify({ dependencies: { [library]: "1.0.0" } }),
            ],
          ];
    }),
  );

export async function outputOf(files: Readonly<Record<string, string>>) {
  const cwd = tree({
    "package.json": "{}\n",
    ...manifestsOf(Object.keys(files)),
    ...files,
  });
  await Bun.$`git init -q && git add -Af`.cwd(cwd).quiet();
  const child = Bun.spawn([process.execPath, CLI, "check"], {
    cwd,
    env: { ...process.env, ...ONE_LINE_EACH },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, error] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
  ]);
  return `${out}\n${error}`;
}

export async function checked(files: Readonly<Record<string, string>>) {
  const output = await outputOf(files);
  return [...output.matchAll(REPORT)].map(({ groups }) => ({
    file: groups?.file ?? "",
    message: groups?.message ?? "",
  }));
}
