import process from "node:process";

import { foldersOf } from "./apps.ts";
import { builtWith, layout } from "./layout.ts";

const root = process.cwd().replaceAll(/[*?!{}[\]\\]/gu, String.raw`\$&`);
export const rootScripts = `${root}/scripts/**`;

export type Names = Record<string, string>;

const WORDS = "[a-z0-9]+(?:-[a-z0-9]+)*";
export const pascal = (words: string) =>
  words
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
export const camel = (words: string) =>
  words.charAt(0) + pascal(words).slice(1);

const KINDS = new Set([...Object.keys(builtWith), "start"]);
const PARTS: Names = {
  route: ".+",
  skill: "(?!verify-)[^/]+",
};

export function pattern(template: string, names: Names = {}) {
  const seen = new Set<string>();
  const group = (name: string) => {
    if (name.includes(",") || KINDS.has(name)) {
      const items = name
        .split(",")
        .flatMap((item) => (KINDS.has(item) ? foldersOf(item) : [item]));
      return `(?:${items.map((item) => RegExp.escape(item)).join("|") || "(?!)"})`;
    }
    const part = PARTS[name];
    if (part !== undefined) {
      return part;
    }
    if (names[name] !== undefined) {
      return names[name];
    }
    if (seen.has(name)) {
      return String.raw`\k<${name}>`;
    }
    seen.add(name);
    return `(?<${name}>${WORDS})`;
  };
  const parts = template.split(/(?<part>\{[^}]+\}|\*\*|\*)/u).map((part) => {
    if (part.startsWith("{")) {
      return group(part.slice(1, -1));
    }
    return { "**": ".+", "*": "[^/]+" }[part] ?? RegExp.escape(part);
  });
  return new RegExp(`^${parts.join("")}$`, "u");
}

const places = layout.flatMap((kind) =>
  kind.files.map((file) => ({ kind, file, match: pattern(file) })),
);

const isTest = (path: string) => /[._](?:test|spec)\.[^./]+$/u.test(path);

export function kindOf(path: string) {
  const place = places.find(
    ({ file, match }) => match.test(path) && (!isTest(path) || isTest(file)),
  );
  return (
    place && {
      kind: place.kind,
      names: { ...place.match.exec(path)?.groups } satisfies Names,
    }
  );
}

const area = (path: string) => path.split("/").slice(0, 3).join("/");

export function strayMessage(path: string) {
  const [top, app = ""] = path.split("/");
  if (
    top === "apps" &&
    ![...KINDS].some((kind) => foldersOf(kind).includes(app))
  ) {
    return `Nothing says what kind of app apps/${app} is. Name one of these in dependencies in its package.json: ${Object.values(builtWith).flat().join(", ")}. Only hono may stand beside another kind.`;
  }
  if (/(?:^|\/)(?:AGENTS|CLAUDE|GEMINI)\.md$/iu.test(path)) {
    return "Delete it. Turn each fact into a check, a clear name in the code, or a line in the skill it belongs to.";
  }
  if (/(?:^|\/)components\.json$/u.test(path)) {
    return "Delete it. Nothing here reads it.";
  }
  if (isTest(path)) {
    return "There are no unit tests. Test what an app calls on the screen, in apps/<app>/e2e/<route>/. Test what no app calls through the API, in its <resource>.test.ts.";
  }
  const near = places
    .map(({ file }) => ({ folder: area(file), file }))
    .filter(
      ({ folder, file }) =>
        file.length > folder.length && pattern(folder).test(area(path)),
    )
    .map(({ folder, file }) => file.slice(folder.length + 1));
  const options =
    near.length > 0
      ? ` In ${area(path)} a file is one of: ${near.join(", ")}.`
      : "";
  return `The layout has no place for ${path}. Move or rename it, or delete it.${options}`;
}
