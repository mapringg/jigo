import { scan, textOf } from "./same-files.ts";

const THEME =
  /@theme\b[^{]*\{(?<body>(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/gu;
const NAME =
  /(?<![\w-])--(?<scale>animate|aspect|blur|breakpoint|container|drop-shadow|ease|font-weight|inset-shadow|leading|perspective|radius|shadow|spacing|text-shadow|text|tracking)-(?<name>\w+(?:-\w+)*)\s*:/gu;
const LOOKS_LIKE_A_COLOR =
  /@utility\s+(?<name>(?:accent|bg|border|caret|decoration|divide|drop-shadow|fill|font|from|inset-ring|inset-shadow|outline|placeholder|ring|shadow|stroke|text|to|via)-[\w-]*\w)\s*\{/gu;

const WIDTH = 80;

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

export async function withStyleNames(text: string) {
  const files = await scan("{apps,packages}/*/src/**/*.css");
  const styles = await Promise.all(files.map(async (file) => textOf(file)));
  const css = styles.join("\n");
  const theme = [...css.matchAll(THEME)]
    .map(({ groups }) => groups?.body ?? "")
    .join("\n");
  const scales = Map.groupBy(
    theme.matchAll(NAME),
    ({ groups }) => groups?.scale ?? "",
  );
  const own = new Set(
    [...css.matchAll(LOOKS_LIKE_A_COLOR)].map(
      ({ groups }) => groups?.name ?? "",
    ),
  );
  const lists = [...scales].map(([scale, found]) =>
    property(scale, new Set(found.map(({ groups }) => groups?.name ?? ""))),
  );
  return text
    .replace("theme: {}", `theme: ${inBraces(lists)}`)
    .replace(
      "classGroups: {}",
      `classGroups: ${inBraces([...own].map((name) => property(name, [name])))}`,
    );
}
