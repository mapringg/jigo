import { spawnSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import packageJson from "../package.json" with { type: "json" };
import { linkModules } from "./linked-modules.ts";
import { tree } from "./tree.ts";

const JIGO = path.join(import.meta.dirname, "..");
const ENTRIES = Object.keys(packageJson.exports)
  .filter((name) => !name.endsWith(".json"))
  .map((name) => name.replace("./", "@mapringg/jigo/"));

test.each([
  {
    types: "web",
    lacks: ["bun-types", "hono"],
    entries: ENTRIES.filter((name) => name.includes("/e2e/")),
  },
  {
    types: "api",
    lacks: [],
    entries: ENTRIES.filter((name) => !name.includes("/e2e/")),
  },
])(
  "a project with the $types types can import every entry for it and pass a plain tsc",
  ({ types, lacks, entries }) => {
    expect.hasAssertions();
    const root = tree({
      "tsconfig.json": JSON.stringify({
        extends: `@mapringg/jigo/tsconfig.${types}.json`,
      }),
      "src/all.ts": entries
        .map((name, at) => `export * as entry${at} from "${name}";`)
        .join("\n"),
    });
    linkModules(root);
    const own = path.join(root, "node_modules/@mapringg/jigo");
    for (const name of ["@mapringg/jigo", ...lacks]) {
      rmSync(path.join(root, "node_modules", name), {
        recursive: true,
        force: true,
      });
    }
    for (const name of ["package.json", ...packageJson.files]) {
      if (!/[*]|dist|skills/u.test(name)) {
        cpSync(path.join(JIGO, name), path.join(own, name), {
          recursive: true,
        });
      }
    }
    for (const name of ["tsconfig.json", `tsconfig.${types}.json`]) {
      cpSync(path.join(JIGO, name), path.join(own, name));
    }
    const { status, stdout } = spawnSync(
      process.execPath,
      ["--bun", path.join(JIGO, "node_modules/.bin/tsc"), "-p", root],
      { encoding: "utf8" },
    );
    expect(stdout).toBe("");
    expect(status).toBe(0);
  },
);
