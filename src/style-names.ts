import path from "node:path";

import { asManifest, scan, textOf } from "./same-files.ts";

const STATEMENT =
  /\/\*[\s\S]*?\*\/|(?<part>(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/(?!\*)|[^"'/;{}])+)|(?<end>[;{}])/gu;
const IMPORT = /^@import\s+(?:url\(\s*)?["'](?<from>[^"']+)["']/u;
const PACKAGE = /^(?<name>(?:@[\w.-]+\/)?[\w.-]+)(?<rest>\/.*)?$/u;
const TOKEN =
  /^--(?<scale>animate|aspect|blur|breakpoint|color|container|drop-shadow|ease|font-weight|inset-shadow|leading|perspective|radius|shadow|spacing|text-shadow|text|tracking)-(?<name>\*|\w+(?:-\w+)*)$/u;
const UTILITY = /^@utility\s+(?<name>\w+(?:-\w+)*)$/u;
const LOOKS_LIKE_A_COLOR =
  /^(?:accent|bg|border|caret|decoration|divide|drop-shadow|fill|font|from|inset-ring|inset-shadow|outline|placeholder|ring|shadow|stroke|text|to|via)-/u;

const WIDTH = 80;

type Statement = { inside: string[]; words: string };
type Names = {
  scales: Map<string, Set<string>>;
  utilities: Map<string, Set<string>>;
};

function statementsOf(css: string) {
  const found: Statement[] = [];
  const inside: string[] = [];
  let words = "";
  for (const { groups } of css.matchAll(STATEMENT)) {
    words += groups?.part ?? "";
    const end = groups?.end;
    if (end === "{") {
      inside.push(words.trim());
    } else if (end !== undefined && words.trim() !== "") {
      found.push({ inside: [...inside], words: words.trim() });
    }
    if (end === "}") {
      inside.pop();
    }
    words = end === undefined ? words : "";
  }
  return found;
}

async function packageFolder(name: string, folder: string): Promise<string> {
  const found = path.join(folder, "node_modules", name);
  if (await Bun.file(path.join(found, "package.json")).exists()) {
    return found;
  }
  const above = path.dirname(folder);
  return above === folder ? "" : packageFolder(name, above);
}

async function resolved(from: string, folder: string) {
  try {
    return await Bun.resolve(from, folder);
  } catch {
    return "";
  }
}

async function fileOf(from: string, folder: string) {
  if (from.startsWith(".")) {
    return path.join(folder, from);
  }
  const { name = "", rest = "" } = PACKAGE.exec(from)?.groups ?? {};
  const home = name === "tailwindcss" ? "" : await packageFolder(name, folder);
  if (home === "") {
    return "";
  }
  const manifest = asManifest(
    await Bun.file(path.join(home, "package.json")).json(),
  );
  const { style } = asManifest(asManifest(manifest.exports)[`.${rest}`]);
  const main = style ?? (rest === "" ? manifest.style : undefined);
  if (typeof main === "string") {
    return path.join(home, main);
  }
  return resolved(from, folder);
}

async function withImports(file: string, seen: string[]): Promise<Statement[]> {
  if (!file.endsWith(".css") || seen.includes(file)) {
    return [];
  }
  const statements = statementsOf(await textOf(file));
  const all = await Promise.all(
    statements.map(async (statement) => {
      const from = IMPORT.exec(statement.words)?.groups?.from;
      return from === undefined
        ? [statement]
        : withImports(await fileOf(from, path.dirname(file)), [...seen, file]);
    }),
  );
  return all.flat();
}

function addToken(scales: Names["scales"], words: string) {
  const colon = words.indexOf(":");
  const key = words.slice(0, colon).trim();
  const isGone = words.slice(colon + 1).trim() === "initial";
  if (key === "--*" && isGone) {
    scales.clear();
  }
  const { scale = "", name = "" } = TOKEN.exec(key)?.groups ?? {};
  if (name === "*" && isGone) {
    scales.delete(scale);
  } else if (isGone) {
    scales.get(scale)?.delete(name);
  } else if (name !== "" && name !== "*") {
    scales.set(scale, (scales.get(scale) ?? new Set()).add(name));
  }
}

function namesIn(statements: Statement[]): Names {
  const scales: Names["scales"] = new Map();
  const utilities: Names["utilities"] = new Map();
  for (const { inside, words } of statements) {
    const [top = "", ...nested] = inside;
    if (/^@theme\b/u.test(top) && nested.length === 0) {
      addToken(scales, words);
    }
    const name = UTILITY.exec(top)?.groups?.name;
    if (name !== undefined) {
      const [set = ""] = words.startsWith("@") ? [words] : words.split(":");
      utilities.set(
        name,
        (utilities.get(name) ?? new Set()).add(
          [...nested, set.trim()].join(" "),
        ),
      );
    }
  }
  const colors = scales.get("color") ?? new Set();
  const sizes = scales.get("text") ?? new Set();
  scales.set("text", sizes.difference(colors));
  scales.delete("color");
  return { scales, utilities };
}

const SHARED = /["'](?<from>@repo\/ui\/[^"'.]+)["']/gu;

async function showsSharedParts(app: string) {
  const files = await scan(`${app}/src/**/*.{ts,tsx,astro}`);
  const texts = await Promise.all(files.map(async (file) => textOf(file)));
  const imports = new Set(
    texts.flatMap((text) =>
      [...text.matchAll(SHARED)].map(({ groups }) => groups?.from ?? ""),
    ),
  );
  const targets = await Promise.all(
    [...imports].map(async (from) => resolved(from, path.resolve(app))),
  );
  return targets.some((file) => file.endsWith(".tsx"));
}

async function entriesOf(folder: string) {
  if (folder !== "packages/ui") {
    return [`${folder}/src/globals.css`];
  }
  const entries = await scan("apps/*/src/globals.css");
  const shows = await Promise.all(
    entries.map(async (entry) =>
      showsSharedParts(path.dirname(path.dirname(entry))),
    ),
  );
  const used = entries.filter((_, index) => shows[index] === true);
  return used.length > 0 ? used : scan("packages/ui/src/*.css");
}

function groupsOf(utilities: Names["utilities"]) {
  const groups = Map.groupBy(utilities.keys(), (name) =>
    [...(utilities.get(name) ?? [])].toSorted().join("; "),
  );
  return [...groups.values()].filter(
    (names) =>
      names.length > 1 || names.some((name) => LOOKS_LIKE_A_COLOR.test(name)),
  );
}

function property(key: string, names: Iterable<string>) {
  const start = `      ${/^\w+$/u.test(key) ? key : `"${key}"`}: [`;
  const items = [...names].map((name) => `"${name}"`);
  const line = `${start}${items.join(", ")}],`;
  return line.length <= WIDTH
    ? line
    : [start, ...items.map((item) => `        ${item},`), "      ],"].join(
        "\n",
      );
}

const inBraces = (lines: string[]) =>
  lines.length === 0 ? "{}" : `{\n${lines.join("\n")}\n    }`;

export async function withStyleNames(text: string, folder: string) {
  const entries = await entriesOf(folder);
  const found = await Promise.all(
    entries.map(async (entry) =>
      namesIn(await withImports(path.resolve(entry), [])),
    ),
  );
  const scales: Names["scales"] = new Map();
  for (const [scale, names] of found.flatMap((each) => [...each.scales])) {
    scales.set(scale, (scales.get(scale) ?? new Set()).union(names));
  }
  const utilities = new Map(found.flatMap((each) => [...each.utilities]));
  const lists = [...scales].filter(([, names]) => names.size > 0);
  return text
    .replace(
      "theme: {}",
      `theme: ${inBraces(lists.map(([scale, names]) => property(scale, names)))}`,
    )
    .replace(
      "classGroups: {}",
      `classGroups: ${inBraces(groupsOf(utilities).map((names) => property(names[0] ?? "", names)))}`,
    );
}
