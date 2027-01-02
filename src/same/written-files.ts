import { readdir } from "node:fs/promises";
import path from "node:path";

export const FOLDER = path.join(import.meta.dirname, "../shared");
export const CN = "cn.ts";
const files = await readdir(FOLDER);
export const WRITTEN = files.filter((name) => name.endsWith(".ts"));

export const FOR_SCREENS = new Set([
  "api-client.ts",
  "api-door.ts",
  "api-answer.ts",
  "api-limits.ts",
  "keep-place.ts",
  "liff-config.ts",
  "never-kept.ts",
  "own-address.ts",
  "page-jumps.ts",
  "page-person.ts",
  "page-search.ts",
  "query-client.ts",
  "react-scan.ts",
  "reads.ts",
  "request-error.ts",
  "root-head.ts",
  "safe-headers.ts",
  "signed-out.ts",
  "start-guards.ts",
  "storage.browser.ts",
  "store.ts",
  "web-config.ts",
  "web-port.ts",
]);
