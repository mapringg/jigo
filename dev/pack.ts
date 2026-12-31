import { rm } from "node:fs/promises";

import packageJson from "../package.json" with { type: "json" };

const HOLDER = "./testing/app-holder.ts";

const sources = Object.entries<unknown>(packageJson.exports)
  .filter(([name]) => name.startsWith("./e2e/"))
  .map(([name, entry]) => {
    const file = name.replace("./e2e/", "");
    const source = `./testing/${file}.ts`;
    const wanted = JSON.stringify({
      types: source,
      bun: source,
      default: `./dist/${file}.js`,
    });
    if (JSON.stringify(entry) !== wanted) {
      throw new Error(`Write ${name} in package.json as ${wanted}`);
    }
    return source;
  });

await rm("dist", { recursive: true, force: true });
await Bun.build({
  entrypoints: [...sources, HOLDER],
  outdir: "dist",
  target: "node",
  packages: "external",
  splitting: true,
});
