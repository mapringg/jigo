import path from "node:path";

import { foldersOf } from "./apps.ts";
import { safeLogTexts } from "./log-plan.ts";
import { resolved, textOf } from "./project-files.ts";

export type Plan = { names: Record<string, string[]>; logTexts: string[] };

const CODE = /\.(?:[cm]?[jt]sx?|astro|html|css)$/u;
const READ =
  /(?:\.(?:[cm]?[jt]sx?|astro|html|jsonc?|ya?ml|toml|md|sh|sql|css|txt|py|conf|tf)|(?:^|\/)[^./]+)$/u;
const IN_LINT = /(?<!\.gen|\.d)\.tsx?$/u;
const CONSTANT = /^export const (?<name>[a-z]\w*)\b/gmu;
const LOCAL_EXPORT = /\bexport\s*(?:type\s*)?\{(?<names>[^}]*)\}/gu;
const NAMED =
  /\bimport\s+(?:type\s+)?(?:\w+\s*,\s*)?\{(?<names>[^}]*)\}\s*from\s*(?<quoted>["'][^"']+["'])/gu;
const QUOTED = /["'`](?=(?<text>[#.@\w][^"'`\s]*)["'`])/gu;

export const upper = (name: string) =>
  name
    .replaceAll(/(?<=[a-z\d])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/gu, "_")
    .toUpperCase();

const hasWord = (words: string, name: string) =>
  new RegExp(String.raw`(?<![\w$])${name}(?![\w$])`, "u").test(words);

type Use = { file: string; names: string[] | undefined };

function usesIn(file: string): [string, Use][] {
  const words = textOf(file);
  const folder = path.dirname(file);
  const named = new Map<number, string[]>();
  for (const { index, 0: all, groups } of words.matchAll(NAMED)) {
    const at = index + all.length - (groups?.quoted ?? "").length;
    named.set(
      at,
      (groups?.names ?? "").split(",").map(
        (item) =>
          item
            .trim()
            .replace(/^type\s+/u, "")
            .split(/\s/u)[0] ?? "",
      ),
    );
  }
  return [...words.matchAll(QUOTED)].flatMap(({ index, groups }) => {
    const target = resolved(groups?.text ?? "", folder);
    return target === undefined
      ? []
      : [[target, { file, names: named.get(index) }]];
  });
}

function canRename(name: string, uses: Use[]) {
  const to = upper(name);
  const isUsed = uses.some(({ names }) => names?.includes(name) === true);
  return (
    isUsed &&
    uses.every(({ file, names }) => {
      if (names === undefined) {
        return false;
      }
      if (!names.includes(name)) {
        return !names.includes(to);
      }
      const words = textOf(file);
      const isPassedOn = [...words.matchAll(LOCAL_EXPORT)].some(({ groups }) =>
        hasWord(groups?.names ?? "", name),
      );
      return IN_LINT.test(file) && !isPassedOn && !hasWord(words, to);
    })
  );
}

function safeNames(files: string[]) {
  const uses = Map.groupBy(
    files
      .filter((file) => CODE.test(file))
      .flatMap((file) => usesIn(path.resolve(file))),
    ([target]) => target,
  );
  const inApi = foldersOf("api").map((app) => `apps/${app}/src/`);
  return Object.fromEntries(
    files
      .filter((file) => inApi.some((folder) => file.startsWith(folder)))
      .map((file) => {
        const full = path.resolve(file);
        const users = (uses.get(full) ?? []).map(([, use]) => use);
        const names = [...textOf(full).matchAll(CONSTANT)].map(
          ({ groups }) => groups?.name ?? "",
        );
        return [
          full,
          names.filter(
            (name) =>
              names.filter((other) => upper(other) === upper(name)).length ===
                1 && canRename(name, users),
          ),
        ] as const;
      })
      .filter(([, names]) => names.length > 0),
  );
}

const isScreenCode = (file: string) => {
  const [top, app = "", folder] = file.split("/");
  return top === "apps" && folder === "src" && !foldersOf("api").includes(app);
};

export function makePlan(files: string[]): Plan {
  return {
    names: safeNames(files),
    logTexts: safeLogTexts(
      files
        .filter((file) => READ.test(file) && !isScreenCode(file))
        .map((file) => ({
          isCode: CODE.test(file),
          isProse: /\.(?:md|txt)$/u.test(file),
          words: textOf(path.resolve(file)),
        })),
    ),
  };
}
