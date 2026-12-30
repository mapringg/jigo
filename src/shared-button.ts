const places = [
  "apps/*/src/components/ui/button.tsx",
  "packages/ui/src/components/button.tsx",
];
const found = await Promise.all(
  places.map(async (place) => Array.fromAsync(new Bun.Glob(place).scan())),
);
const files = found.flat();

const BASE =
  /import\s*\{\s*Button(?:\s+as\s+(?<name>\w+))?,?\s*\}\s*from\s*["']@base-ui\/react\/button["']/u;
const TYPED_BUTTON = /<button\b[^<>]*?\stype=["']button["']/gu;
const TYPES_OF_TYPESCRIPT = /^(?:import|export)? ?type (?=[\w{])/gmu;

const OTHER_SPREAD = /\{\s*\.\.\.(?!props\s*\})/u;

function setsItsType(words: string) {
  const base = BASE.exec(words);
  const tag = base && `<${base.groups?.name ?? "Button"}\\b`;
  const usesBase = tag !== null && new RegExp(tag, "u").test(words);
  const plain = words.match(/<button\b/gu)?.length ?? 0;
  const typed = words.match(TYPED_BUTTON)?.length ?? 0;
  const rest = words
    .replaceAll(TYPED_BUTTON, "")
    .replaceAll(TYPES_OF_TYPESCRIPT, "");
  return (
    (plain > 0 ? plain === typed : usesBase) &&
    !/\btype\b/u.test(rest) &&
    !OTHER_SPREAD.test(words)
  );
}

const safe = new Map(
  await Promise.all(
    files.map(
      async (file) =>
        [
          file.split("/", 2).join("/"),
          setsItsType(await Bun.file(file).text()),
        ] as const,
    ),
  ),
);

const PACKAGE = /^@repo\/ui\/(?:components\/)?button(?:\.tsx)?$/u;

export function isSafeButton(app: string, from: string) {
  if (from === "#/components/ui/button.tsx") {
    return safe.get(`apps/${app}`) ?? false;
  }
  return PACKAGE.test(from) && (safe.get("packages/ui") ?? false);
}
