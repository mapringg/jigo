import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const PROOF = "proof.json";

export function proofHash(dir, list) {
  const hash = createHash("sha256").update(JSON.stringify({ ...list, stage: null, keep: null }));
  const scripts = readdirSync(join(dir, "scripts"), { recursive: true })
    .filter((file) => !/(?:^|\/)\./.test(file) && statSync(join(dir, "scripts", file)).isFile())
    .toSorted();
  for (const file of scripts) hash.update(`\0${file}\0`).update(readFileSync(join(dir, "scripts", file)));
  return hash.digest("hex");
}

export function isProven(dir, list) {
  const file = join(dir, PROOF);
  try {
    return existsSync(file) && JSON.parse(readFileSync(file, "utf8")).checked === proofHash(dir, list);
  } catch {
    return false;
  }
}
