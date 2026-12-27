import process from "node:process";

import { layout } from "./layout.ts";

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

const APPS: Names = {
  screens: "(?!(?:api|email)/)[^/]+",
  react: "(?!(?:api|email|marketing)/)[^/]+",
  router: "(?!(?:api|email|marketing|mobile)/)[^/]+",
  service: "email",
};

export function pattern(template: string, names: Names = {}) {
  const seen = new Set<string>();
  const group = (name: string) => {
    if (name.includes(",")) {
      return `(?:${RegExp.escape(name).replaceAll(String.raw`\x2c`, "|")})`;
    }
    const apps = APPS[name];
    if (apps !== undefined) {
      return apps;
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

export function kindOf(path: string) {
  const place = places.find(({ match }) => match.test(path));
  return (
    place && {
      kind: place.kind,
      names: { ...place.match.exec(path)?.groups } satisfies Names,
    }
  );
}

const area = (path: string) => path.split("/").slice(0, 3).join("/");

export function strayMessage(path: string) {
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
