import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

import { listFiles } from "./files.mjs";

const MANIFEST = /^(?:apps\/[^/]+\/|packages\/[^/]+\/)?package\.json$/;
const WORKSPACE = "pnpm-workspace.yaml";
const EXACT = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;
const FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

const problem = (place, version) =>
  `${place}: Pin hono to one exact version, such as 5.0.5, instead of ${version}, because defineHandler is experimental and may change in a minor release.`;

function catalogsOf(root) {
  const file = join(root, WORKSPACE);
  const { catalog = {}, catalogs = {} } = (existsSync(file) && parse(readFileSync(file, "utf8"))) || {};
  return { default: catalog, ...catalogs };
}

export function honoPinProblems(root) {
  const catalogs = catalogsOf(root);
  const found = new Set();
  for (const file of listFiles(root).filter((name) => MANIFEST.test(name))) {
    const manifest = JSON.parse(readFileSync(join(root, file), "utf8"));
    for (const version of FIELDS.map((field) => manifest[field]?.hono).filter(Boolean)) {
      const name = version.startsWith("catalog:") ? version.slice("catalog:".length) || "default" : null;
      const pinned = name === null ? version : catalogs[name]?.hono;
      if (EXACT.test(pinned ?? "")) continue;
      found.add(name === null ? problem(file, version) : problem(WORKSPACE, pinned ?? "no version"));
    }
  }
  return [...found];
}
