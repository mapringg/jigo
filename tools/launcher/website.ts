import path from "node:path";
import { pathToFileURL } from "node:url";

import { isObject } from "../values.ts";
import { endWithRunner } from "./end-with-runner.ts";

type Settings = {
  readonly logLevel: "warn";
  readonly server?: { readonly host: string; readonly port: number };
};
type Astro = {
  readonly build: (settings: Settings) => Promise<void>;
  readonly preview: (settings: Settings) => Promise<unknown>;
};

const isAstro = (value: unknown): value is Astro =>
  isObject(value) &&
  typeof value.build === "function" &&
  typeof value.preview === "function";

endWithRunner();
const app = pathToFileURL(path.join(process.cwd(), "package.json")).href;
const astro: unknown = await import(import.meta.resolve("astro", app));
if (!isAstro(astro)) {
  throw new Error("This version of Astro has no build and preview functions.");
}

await astro.build({ logLevel: "warn" });
await astro.preview({
  logLevel: "warn",
  server: { host: "127.0.0.1", port: Number(process.argv[2]) },
});
