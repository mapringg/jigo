import { rm } from "node:fs/promises";

import packageJson from "../package.json" with { type: "json" };

const HOLDER = "./tools/launcher/holder.ts";

const sources = Object.entries<unknown>(packageJson.exports)
  .filter(([name]) => name.startsWith("./e2e/"))
  .map(([name, entry]) => {
    const source = Object.values(entry ?? {}).map(String)[0] ?? "";
    const wanted = JSON.stringify({
      types: source,
      bun: source,
      default: source.replace("tools", "dist").replace(/\.ts$/u, ".js"),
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
  root: "tools",
  naming: { chunk: "chunks/[name]-[hash].[ext]" },
  target: "node",
  packages: "external",
  splitting: true,
});
