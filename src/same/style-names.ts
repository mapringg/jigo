import { realpath } from "node:fs/promises";
import path from "node:path";

import { asManifest, scan, textOf } from "./same-files.ts";

const STATEMENT =
  /\/\*[\s\S]*?\*\/|(?<part>(?:url\([^"')]*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/(?!\*)|[^"'/;{}])+)|(?<end>[;{}])/gu;
const IMPORT = /^@import\s+(?:url\(\s*)?["']?(?<from>[^"')\s]+)/u;
const PACKAGE = /^(?<name>(?:@[\w.-]+\/)?[\w.-]+)(?<rest>\/.*)?$/u;
const TOKEN =
  /^--(?<scale>animate|aspect|background-image|blur|breakpoint|color|container|drop-shadow|ease|font-weight|inset-shadow|leading|perspective|radius|shadow|spacing|text-shadow|text|tracking)-(?<name>\*|(?:\w|\\\.)+(?:-(?:\w|\\\.)+)*)$/u;
const UTILITY = /^@utility\s+-?(?<name>\w+(?:-\w+)*(?:-\*)?)$/u;
const LOOKS_LIKE_A_COLOR =
  /^(?:accent|bg|border|caret|decoration|divide|drop-shadow|fill|font|from|inset-ring|inset-shadow|outline|placeholder|ring|shadow|stroke|text|to|via)-/u;
const LOOKS_LIKE_A_SIZE = /^(?:base|(?:\d+(?:[._]\d+)?)?(?:xs|sm|md|lg|xl))$/u;

const IMAGES = "background-image";
const FORMAT = [
  "fmt",
  "--no-script",
  "--no-config",
  "--no-editorconfig",
  "--sort-imports",
  "--stdin-filepath=cn.ts",
];

type Statement = { inside: string[]; words: string };
type Names = {
  colors: Set<string>;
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
    return realpath(found);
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
  const near = path.join(folder, from.endsWith(".css") ? from : `${from}.css`);
  if (from.startsWith(".") || (await Bun.file(near).exists())) {
    return near;
  }
  const { name = "", rest = "" } = PACKAGE.exec(from)?.groups ?? {};
  const home = name === "tailwindcss" ? "" : await packageFolder(name, folder);
  if (home === "") {
    return "";
  }
  const manifest = asManifest(
    await Bun.file(path.join(home, "package.json")).json(),
  );
  const all = asManifest(manifest.exports);
  const { style } = asManifest(all[`.${rest}`] ?? (rest === "" ? all : {}));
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
  const plain = name.replaceAll(String.raw`\.`, ".");
  const names = new Set([plain, plain.replaceAll(/(?<=\d)_(?=\d)/gu, ".")]);
  if (name === "*" && isGone) {
    scales.delete(scale);
  } else if (isGone) {
    scales.set(scale, (scales.get(scale) ?? new Set()).difference(names));
  } else if (name !== "" && name !== "*") {
    scales.set(scale, (scales.get(scale) ?? new Set()).union(names));
  }
}

const DIRECTION = /\b(?<side>ltr|rtl)\b/u;

function setIn(nested: string[], name: string) {
  const around = nested
    .filter((each) => !each.startsWith("@supports"))
    .map((each) => DIRECTION.exec(each)?.groups?.side ?? each);
  return [...around, name].join(" ");
}

function namesIn(statements: Statement[]): Names {
  const scales: Names["scales"] = new Map();
  const utilities: Names["utilities"] = new Map();
  for (const { inside, words } of statements) {
    const [top = "", ...nested] = inside;
    if (/^@theme\b/u.test(inside.at(-1) ?? "")) {
      addToken(scales, words);
    }
    const name = UTILITY.exec(top)?.groups?.name;
    if (name !== undefined) {
      const [set = ""] = words.startsWith("@") ? [words] : words.split(":");
      utilities.set(
        name,
        (utilities.get(name) ?? new Set()).add(setIn(nested, set.trim())),
      );
    }
  }
  const colors = scales.get("color") ?? new Set<string>();
  const sizes = scales.get("text") ?? new Set();
  scales.set("text", sizes.difference(colors));
  const images = scales.get(IMAGES) ?? new Set();
  scales.set(IMAGES, images.difference(colors));
  scales.delete("color");
  return { colors, scales, utilities };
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

function inEveryDirection(set: Set<string>) {
  const both = (each: string) => {
    const rest = each.replace(/^(?:ltr|rtl) /u, "");
    return set.has(`ltr ${rest}`) && set.has(`rtl ${rest}`) ? rest : each;
  };
  return new Set([...set].map((each) => both(each)));
}

function groupsOf(utilities: Names["utilities"]) {
  const groups = Map.groupBy(utilities.keys(), (name) =>
    [...inEveryDirection(utilities.get(name) ?? new Set())]
      .toSorted()
      .join("; "),
  );
  const starts = [...utilities.keys()]
    .filter((name) => name.endsWith("*"))
    .map((name) => name.slice(0, -1));
  return [...groups.values()].filter(
    (names) =>
      names.length > 1 ||
      names.some(
        (name) =>
          LOOKS_LIKE_A_COLOR.test(name) ||
          starts.some((start) => name.startsWith(start)),
      ),
  );
}

const quoted = (key: string) => (/^[a-z_]\w*$/iu.test(key) ? key : `"${key}"`);
const property = (key: string, items: string[]) =>
  `${quoted(key)}: [${items.join(", ")}],`;

const item = (name: string) =>
  name.endsWith("-*")
    ? `{ ${quoted(name.slice(0, -2))}: [() => true] }`
    : `"${name}"`;

const inBraces = (lines: string[]) =>
  lines.length === 0 ? "{}" : `{\n${lines.join("\n")}\n}`;

async function formatted(code: string) {
  const child = Bun.spawn([process.execPath, ...FORMAT], {
    stdin: new Blob([code]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [text, error, status] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  if (status !== 0) {
    throw new Error(`The formatter refused cn.ts:\n${error}`);
  }
  return text;
}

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
  const images = [...(scales.get(IMAGES) ?? [])].map((name) => `"bg-${name}"`);
  scales.delete(IMAGES);
  const lists = [...scales].filter(([, names]) => names.size > 0);
  const colors = new Set(found.flatMap((each) => [...each.colors]))
    .difference(scales.get("text") ?? new Set())
    .values()
    .filter((name) => LOOKS_LIKE_A_SIZE.test(name))
    .map((name) => `"text-${name}"`)
    .toArray();
  const groups = groupsOf(utilities).map((names) =>
    property(
      `own-${names[0] ?? ""}`,
      names.map((name) => item(name)),
    ),
  );
  const code = text
    .replace(
      "theme: {}",
      `theme: ${inBraces(
        lists.map(([scale, names]) =>
          property(
            scale,
            [...names].map((name) => item(name)),
          ),
        ),
      )}`,
    )
    .replace(
      "classGroups: {}",
      `classGroups: ${inBraces([...(images.length > 0 ? [property("bg-image", images)] : []), ...(colors.length > 0 ? [property("text-color", colors)] : []), ...groups])}`,
    );
  return formatted(code);
}
