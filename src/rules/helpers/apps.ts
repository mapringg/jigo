import { builtWith } from "../file/kind.ts";

const paths = await Array.fromAsync(new Bun.Glob("apps/*/package.json").scan());
const apps = await Promise.all(
  paths.map(async (path) => {
    const manifest: unknown = await Bun.file(path).json();
    const { dependencies }: Record<string, unknown> = Object.fromEntries(
      Object.entries(manifest ?? {}),
    );
    const uses = new Set(Object.keys(dependencies ?? {}));
    const kinds = Object.entries(builtWith)
      .filter(([, names]) => names.some((name) => uses.has(name)))
      .map(([kind]) => kind);
    return {
      name: path.split("/")[1] ?? "",
      kind: kinds.join(" ").replace(/^api (?=.)/u, ""),
      hasServer: uses.has("@tanstack/react-start"),
    };
  }),
);

export const foldersOf = (kind: string) =>
  apps
    .filter((app) =>
      kind === "start"
        ? app.kind === "web" && app.hasServer
        : app.kind === kind,
    )
    .map(({ name }) => name);

export const screens = ["web", "mobile", "marketing"]
  .flatMap((kind) => foldersOf(kind))
  .map((name) => `apps/${name}`);
