import { readFileSync } from "node:fs";
import path from "node:path";

const LOCAL = /^(?:\.{1,2}\/|#)/u;
const FROM = /\bfrom\s*["'](?<from>[^"']+)["']/gu;

const texts = new Map<string, string>();

export function textOf(file: string) {
  let words = texts.get(file);
  if (words === undefined) {
    try {
      words = readFileSync(file, "utf8");
    } catch {
      words = "";
    }
    texts.set(file, words);
  }
  return words;
}

export function resolved(from: string, folder: string) {
  try {
    const file = Bun.resolveSync(from.replace(/\?.*$/u, ""), folder);
    return path.isAbsolute(file) && !file.includes("/node_modules/")
      ? file
      : undefined;
  } catch {
    return undefined;
  }
}

const mini = new Map<string, boolean>();

export function hasOnlyFullZod(file: string): boolean {
  const known = mini.get(file);
  if (known !== undefined) {
    return known;
  }
  mini.set(file, true);
  const folder = path.dirname(file);
  const isFull = [...textOf(file).matchAll(FROM)].every(({ groups }) => {
    const from = groups?.from ?? "";
    const next = resolved(from, folder);
    return next === undefined
      ? from !== "zod/mini" && !LOCAL.test(from)
      : hasOnlyFullZod(next);
  });
  mini.set(file, isFull);
  return isFull;
}
