import { builtWith } from "./layout.ts";

const paths = await Array.fromAsync(new Bun.Glob("apps/*/package.json").scan());
const apps = await Promise.all(
  paths.map(async (path) => {
    const text = await Bun.file(path).text();
    const [uses = ""] = /"dependencies":\s*\{[^}]*/u.exec(text) ?? [];
    const kinds = Object.entries(builtWith)
      .filter(([, names]) => names.some((name) => uses.includes(`"${name}":`)))
      .map(([kind]) => kind);
    return {
      name: path.split("/")[1] ?? "",
      kind: kinds.join(" ").replace(/^api (?=.)/u, ""),
      isStart: uses.includes('"@tanstack/react-start":'),
    };
  }),
);

export const foldersOf = (kind: string) =>
  apps
    .filter((app) => (kind === "start" ? app.isStart : app.kind === kind))
    .map(({ name }) => name);
