export const QUERY = "@tanstack/react-query";

const LISTS =
  /\bexport\s*(?:type\s*)?\{(?<names>[^}]*)\}\s*from\s*["']@tanstack\/react-query["']/gu;

const files = await Array.fromAsync(
  new Bun.Glob("apps/*/src/lib/query.ts").scan(),
);

const passedOn = new Map(
  await Promise.all(
    files.map(async (file) => {
      const words = await Bun.file(file).text();
      const names = [...words.matchAll(LISTS)].flatMap(({ groups }) =>
        (groups?.names ?? "")
          .split(",")
          .map((name) => name.trim().replace(/^type\s+/u, ""))
          .filter((name) => name !== ""),
      );
      return [file.split("/")[1] ?? "", new Set(names)] as const;
    }),
  ),
);

export const isPassedOn = (app: string, name: string) =>
  passedOn.get(app)?.has(name) ?? false;
