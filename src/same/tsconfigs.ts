import { foldersOf } from "../rules/helpers/apps.ts";
import { asManifest, replace, scan, textOf } from "./same-files.ts";

const JIGO = "@mapringg/jigo";
const SHARED = "tsconfig.json";
const ASTRO = "astro/tsconfigs/strict";
const EXPO_INCLUDE = [
  "**/*.ts",
  "**/*.tsx",
  ".expo/types/**/*.ts",
  "expo-env.d.ts",
];
const OWN = new Set(["$schema", "extends", "compilerOptions", "exclude"]);

async function manifestIn(file: string) {
  try {
    return asManifest(JSON.parse(await textOf(file)));
  } catch {
    return undefined;
  }
}

async function expoInclude(app: string) {
  const settings = (await manifestIn(`apps/${app}/app.json`)) ?? {};
  const { experiments } = asManifest(settings.expo ?? settings);
  return asManifest(experiments).typedRoutes === true
    ? EXPO_INCLUDE
    : undefined;
}

type Wanted = {
  readonly file: string;
  readonly base: string;
  readonly include?: string[] | undefined;
};

async function wantedFiles(): Promise<Wanted[]> {
  const packages = await scan("packages/{ui,shared}/package.json");
  const mobile = foldersOf("mobile").map(async (app) => ({
    file: `apps/${app}/${SHARED}`,
    base: "tsconfig.mobile.json",
    include: await expoInclude(app),
  }));
  return [
    { file: SHARED, base: SHARED },
    ...["api", "web", "marketing"].flatMap((kind) =>
      foldersOf(kind).map((app) => ({
        file: `apps/${app}/${SHARED}`,
        base: `tsconfig.${kind}.json`,
      })),
    ),
    ...(await Promise.all(mobile)),
    ...packages.map((file) => ({
      file: file.replace("package.json", SHARED),
      base: "tsconfig.package.json",
    })),
  ];
}

const extendedBy = ({ base }: Wanted) =>
  base === "tsconfig.marketing.json"
    ? [ASTRO, `${JIGO}/${base}`]
    : `${JIGO}/${base}`;

async function optionsIn(name: string) {
  const file = new URL(`../../config/${name}`, import.meta.url).pathname;
  const settings = await manifestIn(file);
  return asManifest(settings?.compilerOptions);
}

const listIn = (value: unknown) =>
  Array.isArray(value) ? value.map(String) : [];
const isWide = (part: string) => /[*?]/u.test(part);

function hidesCode(entry: string) {
  const [folder = "", inside = "*"] = entry
    .replace(/^\$\{configDir\}/u, ".")
    .split("/")
    .filter((part) => part !== "." && part !== "");
  return (
    entry.split("/").includes("..") ||
    folder === "" ||
    isWide(folder) ||
    (["src", "e2e"].includes(folder) && isWide(inside))
  );
}

async function problemsIn(wanted: Wanted) {
  const { file, base, include } = wanted;
  if ((await textOf(file)) === "") {
    return [`${file}: Run bun run fix. It writes this file.`];
  }
  const found = await manifestIn(file);
  if (found === undefined) {
    return [`${file}: Write valid JSON.`];
  }
  const options = asManifest(found.compilerOptions);
  const { types: wantedTypes, ...decided } = {
    ...(await optionsIn(SHARED)),
    ...(await optionsIn(base)),
  };
  const types = new Set(
    listIn("types" in options ? options.types : wantedTypes),
  );
  const lost = listIn(wantedTypes).filter((name) => !types.has(name));
  const extra = [
    ...Object.keys(found).filter(
      (key) =>
        !(OWN.has(key) || (key === "include" && include)) ||
        (key === "exclude" && file === SHARED),
    ),
    ...Object.keys(options).filter((key) => key in decided),
    ...(file !== SHARED &&
    listIn(found.exclude).some((entry) => hidesCode(entry))
      ? ["exclude"]
      : []),
  ];
  const extended = extendedBy(wanted);
  return [
    ...(Bun.deepEquals(found.extends, extended)
      ? []
      : [`Write "extends": ${JSON.stringify(extended)}, as in every project.`]),
    ...(include === undefined || Bun.deepEquals(found.include, include)
      ? []
      : [
          "Run bun run fix. It writes the include that Expo wants, so starting the app does not change this file.",
        ]),
    ...(extra.length > 0
      ? [
          `Delete ${extra.join(", ")}. The file that it extends decides this for every project.`,
        ]
      : []),
    ...(lost.length > 0
      ? [
          `Add ${lost.join(", ")} to types. A list here replaces the one of the file that it extends.`,
        ]
      : []),
  ].map((problem) => `${file}: ${problem}`);
}

export async function tsconfigProblems() {
  const files = await wantedFiles();
  const found = await Promise.all(files.map(async (each) => problemsIn(each)));
  return found.flat();
}

export async function repairTsconfigs() {
  const files = await wantedFiles();
  await Promise.all(
    files.map(async (wanted) => {
      const { file, include } = wanted;
      const isMissing = (await textOf(file)) === "";
      const found = isMissing
        ? { extends: extendedBy(wanted) }
        : await manifestIn(file);
      const isWrong =
        include !== undefined && !Bun.deepEquals(found?.include, include);
      if (found && (isMissing || isWrong)) {
        const next = { ...found, ...(include && { include }) };
        await replace(file, `${JSON.stringify(next, null, 2)}\n`);
      }
    }),
  );
}
