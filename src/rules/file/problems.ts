import path from "node:path";

import { isMarkdown } from "../../commands/markdown.ts";
import { ALL, git, present } from "../helpers/git.ts";
import { comments } from "./comments.ts";
import { kindOf, pattern, strayMessage } from "./places.ts";

function missingBeside(
  file: string,
  { kind, names }: NonNullable<ReturnType<typeof kindOf>>,
  files: string[],
) {
  return (kind.beside ?? [])
    .map((template) =>
      path.join(
        path.dirname(file),
        template.replaceAll(
          /\{(?<name>\w+)\}/gu,
          (part, name: string) => names[name] ?? part,
        ),
      ),
    )
    .filter((name) => !files.some((other) => pattern(name).test(other)))
    .map((name) => `${file}: Add ${name}. ${kind.is} needs it.`);
}

const PAGE =
  /^(?<app>apps\/[^/]+)\/src\/(?:routes|app|pages)\/(?!(?:.+\/)?(?:-|_layout\.tsx$))(?<page>.+)\.(?:tsx|astro)$/u;

function routeOf(page: string) {
  const parts = page
    .replaceAll(/\[[^\]]*\]/gu, "")
    .split(/[/.]/u)
    .filter((part) => !/^(?:[_$({+].*|index|lazy|route|)$/u.test(part));
  return parts.map((part) => part.replace(/_$/u, "")).join("/") || "home";
}

function wrongRoute(file: string, files: string[]) {
  const [app = "", route = ""] = path.dirname(file).split("/e2e/");
  const pages = files.flatMap((name) => {
    const { groups } = PAGE.exec(name) ?? {};
    return groups?.app === app ? [routeOf(groups.page ?? "")] : [];
  });
  const routes = [...new Set([...pages.toSorted(), "shared"])];
  return routes.includes(route)
    ? []
    : [
        `${file}: ${app} has no route ${route}. Name the folder in e2e/ after one of: ${routes.join(", ")}.`,
      ];
}

const ROUTE = /^(?<path>apps\/[^/]+\/src\/routes\/(?:.+\/)?[^/]+)\.tsx$/u;

function wrongPageName(file: string, files: string[]) {
  const route = ROUTE.exec(file)?.groups?.path;
  if (route === undefined) {
    return [];
  }
  const lazy = route.endsWith(".lazy") ? ".lazy" : "";
  const name = path.basename(route, lazy);
  const page = `${path.dirname(route)}/${name}`;
  const parts = name.replaceAll(/\[[^\]]*\]/gu, "x").split(".");
  if (parts.length > 1) {
    const folders = `${path.dirname(route)}/${name.split(/\.(?![^[]*\])/u).join("/")}${lazy}`;
    return [
      `${file}: Move it to ${folders}.tsx. Each part of the address is a folder.`,
    ];
  }
  return files.some((other) => other.startsWith(`${page}/`))
    ? [
        `${file}: Move it to ${page}/route${lazy}.tsx, beside the pages that it holds.`,
      ]
    : [];
}

async function textProblems(file: string, text: Record<string, string>) {
  const words = await Bun.file(file).text();
  return Object.entries(text)
    .filter(([wrong]) => new RegExp(wrong, "imu").test(words))
    .map(([, message]) => `${file}: ${message}`);
}

async function changedSince(base: string) {
  const since = await git(
    "diff",
    "-z",
    "--name-only",
    "--no-renames",
    "--diff-filter=AM",
    "--merge-base",
    base,
  );
  return [...since, ...(await present("--others", "--exclude-standard"))];
}

async function baseOf(given: string) {
  const isGiven = !/^0*$/u.test(given);
  const names = isGiven
    ? [given]
    : ["origin/develop", "origin/main", "origin/HEAD", "HEAD"];
  const known = await Promise.all(
    names.map(async (name) => {
      const { exitCode } =
        await Bun.$`git rev-parse --verify --quiet ${`${name}^{commit}`}`
          .quiet()
          .nothrow();
      return exitCode === 0;
    }),
  );
  const found = names.find((_, index) => known[index] === true);
  if (isGiven && found === undefined) {
    throw new Error(`Git does not know ${given}. Fetch it first.`);
  }
  return found;
}

export async function layoutProblems(given = "") {
  const files = await present(...ALL);
  const base = await baseOf(given);
  const changed = new Set(
    base === undefined ? files : await changedSince(base),
  );
  const hidden = await present("--cached", "--ignored", "--exclude-standard");
  const problems = await Promise.all(
    files.map(async (file) => {
      if (isMarkdown(file)) {
        return [];
      }
      const found = kindOf(file);
      if (!found) {
        return [`${file}: ${strayMessage(file)}`];
      }
      const { kind } = found;
      const text = { ...kind.text, ...comments[path.extname(file)] };
      const isOld = kind.onlyNew === true && !changed.has(file);
      const reads = Object.keys(text).length > 0 && !isOld;
      return [
        ...missingBeside(file, found, files),
        ...wrongPageName(file, files),
        ...(kind.byRoute === true ? wrongRoute(file, files) : []),
        ...(reads ? await textProblems(file, text) : []),
      ];
    }),
  );
  return [
    ...hidden.map(
      (file) =>
        `${file}: Take it out of .gitignore or out of Git. The checks skip ignored files.`,
    ),
    ...problems.flat(),
  ];
}
