import packageJson from "../package.json" with { type: "json" };

const HOLDER = "./testing/app-holder.ts";

const entries = Object.entries<string | { bun: string; default: string }>(
  packageJson.exports,
).filter(([name]) => name.startsWith("./e2e/"));

const sources = entries.map(([name, entry]) => {
  const built =
    typeof entry === "string"
      ? undefined
      : entry.bun.replace(
          /^\.\/testing\/(?<name>.+)\.ts$/u,
          "./dist/$<name>.js",
        );
  if (typeof entry === "string" || entry.default !== built) {
    throw new Error(
      `Give ${name} in package.json types, bun and default, as ./e2e/app has`,
    );
  }
  return entry.bun;
});

await Bun.build({
  entrypoints: [...sources, HOLDER],
  outdir: "dist",
  target: "node",
});
