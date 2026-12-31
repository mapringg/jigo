import { foldersOf } from "./apps.ts";
import { asManifest, replace, scan, textOf } from "./same-files.ts";

const JIGO = "@mapringg/jigo";
const ASTRO = "astro/tsconfigs/strict";
const OWN = new Set(["$schema", "extends", "compilerOptions", "exclude"]);

async function wantedFiles() {
  const packages = await scan("packages/{ui,shared}/package.json");
  return [
    ...["api", "mobile", "web", "website"].flatMap((kind) =>
      foldersOf(kind).map((app) => ({ folder: `apps/${app}`, kind })),
    ),
    ...packages.map((file) => ({
      folder: file.replace("/package.json", ""),
      kind: "package",
    })),
  ].map(({ folder, kind }) => {
    const base = `${JIGO}/tsconfig.${kind}.json`;
    return {
      file: `${folder}/tsconfig.json`,
      kind,
      extended: kind === "website" ? [ASTRO, base] : base,
    };
  });
}

const typesIn = (options: unknown) => {
  const { types } = asManifest(options);
  return Array.isArray(types) ? types.map(String) : undefined;
};

async function baseTypes(kind: string) {
  const file = new URL(`../tsconfig.${kind}.json`, import.meta.url).pathname;
  const text = await textOf(file);
  const { compilerOptions } = asManifest(JSON.parse(text));
  return typesIn(compilerOptions) ?? [];
}

type Wanted = Awaited<ReturnType<typeof wantedFiles>>[number];

async function problemsIn({ file, kind, extended }: Wanted) {
  const text = await textOf(file);
  if (text === "") {
    return [`${file}: Run bun run fix. It writes this file.`];
  }
  const found = (() => {
    try {
      return asManifest(JSON.parse(text));
    } catch {
      return undefined;
    }
  })();
  if (found === undefined) {
    return [`${file}: Write valid JSON.`];
  }
  const options = asManifest(found.compilerOptions);
  const types = typesIn(options);
  const wantedTypes = await baseTypes(kind);
  const lost = wantedTypes.filter((name) => types?.includes(name) === false);
  const extra = [
    ...Object.keys(found).filter((key) => !OWN.has(key)),
    ...("lib" in options ? ["lib"] : []),
  ];
  return [
    ...(Bun.deepEquals(found.extends, extended)
      ? []
      : [
          `${file}: Write "extends": ${JSON.stringify(extended)}, as in every project.`,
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
    files.map(async ({ file, extended }) => {
      if ((await textOf(file)) === "") {
        await replace(
          file,
          `${JSON.stringify({ extends: extended }, null, 2)}\n`,
        );
      }
    }),
  );
}
