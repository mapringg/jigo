import { foldersOf } from "./apps.ts";
import { asManifest, replace, scan, textOf } from "./same-files.ts";

const JIGO = "@mapringg/jigo";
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

async function includeOf(folder: string, kind: string) {
  if (kind !== "mobile") {
    return undefined;
  }
  const settings = (await manifestIn(`${folder}/app.json`)) ?? {};
  const { experiments } = asManifest(settings.expo ?? settings);
  const { typedRoutes } = asManifest(experiments);
  return typedRoutes === true ? EXPO_INCLUDE : undefined;
}

async function wantedFiles() {
  const packages = await scan("packages/{ui,shared}/package.json");
  const wanted = [
    ...["api", "mobile", "web", "website"].flatMap((kind) =>
      foldersOf(kind).map((app) => ({ folder: `apps/${app}`, kind })),
    ),
    ...packages.map((file) => ({
      folder: file.replace("/package.json", ""),
      kind: "package",
    })),
  ];
  return Promise.all(
    wanted.map(async ({ folder, kind }) => {
      const base = `${JIGO}/tsconfig.${kind}.json`;
      return {
        file: `${folder}/tsconfig.json`,
        kind,
        extended: kind === "website" ? [ASTRO, base] : base,
        include: await includeOf(folder, kind),
      };
    }),
  );
}

const typesIn = (options: unknown) => {
  const { types } = asManifest(options);
  return Array.isArray(types) ? types.map(String) : undefined;
};

async function optionsIn(name: string) {
  const file = new URL(`../${name}`, import.meta.url).pathname;
  const { compilerOptions } = asManifest(JSON.parse(await textOf(file)));
  return asManifest(compilerOptions);
}

const isWide = (part: string) => /[*?]/u.test(part);

function hidesCode(entry: unknown) {
  const [folder = "", inside = "*"] = String(entry)
    .replace(/^\$\{configDir\}/u, ".")
    .split("/")
    .filter((part) => part !== "." && part !== "");
  return (
    String(entry).split("/").includes("..") ||
    folder === "" ||
    isWide(folder) ||
    (["src", "e2e"].includes(folder) && isWide(inside))
  );
}

type Wanted = Awaited<ReturnType<typeof wantedFiles>>[number];

async function problemsIn({ file, kind, extended, include }: Wanted) {
  if ((await textOf(file)) === "") {
    return [`${file}: Run bun run fix. It writes this file.`];
  }
  const found = await manifestIn(file);
  if (found === undefined) {
    return [`${file}: Write valid JSON.`];
  }
  const options = asManifest(found.compilerOptions);
  const types = typesIn(options);
  const ofKind = await optionsIn(`tsconfig.${kind}.json`);
  const wantedTypes = typesIn(ofKind) ?? [];
  const { types: _, ...decided } = {
    ...(await optionsIn("tsconfig.json")),
    ...ofKind,
  };
  const excluded = Array.isArray(found.exclude) ? found.exclude : [];
  const lost = wantedTypes.filter((name) => types?.includes(name) === false);
  const extra = [
    ...Object.keys(found).filter(
      (key) => !OWN.has(key) && !(key === "include" && include),
    ),
    ...Object.keys(options).filter((key) => key in decided),
    ...("types" in options && types === undefined ? ["types"] : []),
    ...(excluded.some((entry) => hidesCode(entry)) ? ["exclude"] : []),
  ];
  return [
    ...(Bun.deepEquals(found.extends, extended)
      ? []
      : [
          `${file}: Write "extends": ${JSON.stringify(extended)}, as in every project.`,
        ]),
    ...(include === undefined || Bun.deepEquals(found.include, include)
      ? []
      : [
          `${file}: Run bun run fix. It writes the include that Expo wants, so starting the app does not change this file.`,
        ]),
    ...(extra.length > 0
      ? [
          `${file}: Delete ${extra.join(", ")}. The file that it extends decides this for every project.`,
        ]
      : []),
    ...(lost.length > 0
      ? [
          `${file}: Add ${lost.join(", ")} to types. A list here replaces the one of the file that it extends.`,
        ]
      : []),
  ];
}

export async function tsconfigProblems() {
  const files = await wantedFiles();
  const found = await Promise.all(files.map(async (each) => problemsIn(each)));
  return found.flat();
}

export async function repairTsconfigs() {
  const files = await wantedFiles();
  await Promise.all(
    files.map(async ({ file, extended, include }) => {
      const isMissing = (await textOf(file)) === "";
      const found = isMissing ? { extends: extended } : await manifestIn(file);
      const isWrong =
        include !== undefined && !Bun.deepEquals(found?.include, include);
      if (found && (isMissing || isWrong)) {
        const next = { ...found, ...(include && { include }) };
        await replace(file, `${JSON.stringify(next, null, 2)}\n`);
      }
    }),
  );
}
