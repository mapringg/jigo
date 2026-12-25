import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { honoPinProblems } from "../core/hono-pin.mjs";
import { tree } from "./tree.mjs";

const json = JSON.stringify;
const api = (hono) => ({ "apps/api/package.json": json({ dependencies: { hono } }) });
const advice = (place, version) =>
  `${place}: Pin hono to one exact version, such as 5.0.5, instead of ${version}, because defineHandler is experimental and may change in a minor release.`;

test("hono is pinned to an exact version, in the package or the catalog", (t) => {
  const file = "apps/api/package.json";
  const workspace = "pnpm-workspace.yaml";
  for (const [files, expected] of [
    [api("5.0.5"), []],
    [api("^5.0.5"), [advice(file, "^5.0.5")]],
    [api("~5.0.5"), [advice(file, "~5.0.5")]],
    [api("5"), [advice(file, "5")]],
    [api("latest"), [advice(file, "latest")]],
    [{ ...api("catalog:"), [workspace]: "catalog:\n  hono: 5.0.5\n" }, []],
    [{ ...api("catalog:"), [workspace]: "catalog:\n  hono: ^5.0.5\n" }, [advice(workspace, "^5.0.5")]],
    [{ ...api("catalog:api"), [workspace]: "catalogs:\n  api:\n    hono: 5.0.5\n" }, []],
    [{ ...api("catalog:api"), [workspace]: "catalog:\n  hono: 5.0.5\n" }, [advice(workspace, "no version")]],
    [api("catalog:"), [advice(workspace, "no version")]],
    [{ "package.json": json({ dependencies: { react: "^19.0.0" } }) }, []],
    [{ "packages/ui/package.json": json({ peerDependencies: { hono: "^5.0.0" } }) }, []],
    [{ [workspace]: "" }, []],
  ])
    deepEqual(honoPinProblems(tree(t, files)), expected, json(files));
  deepEqual(
    honoPinProblems(
      tree(t, {
        ...api("catalog:"),
        "apps/web/package.json": json({ dependencies: { hono: "catalog:" } }),
        [workspace]: "catalog:\n  hono: ^5\n",
      }),
    ),
    [advice(workspace, "^5")],
  );
});
