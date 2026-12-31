import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";

import { screens } from "./apps.ts";
import { isLink, replace, scan, textOf } from "./same-files.ts";
import { withStyleNames } from "./style-names.ts";

const FOLDER = path.join(import.meta.dirname, "shared");

const CN = "cn.ts";
const UI = "packages/ui";

const imports = (text: string, name: string) =>
  ["#", "/src"].some(
    (start) =>
      text.includes(`"${start}/lib/${name}"`) ||
      text.includes(`'${start}/lib/${name}'`),
  );

const FOR_SCREENS = new Set([
  "api-client.ts",
  "api-door.ts",
  "api-answer.ts",
  "api-limits.ts",
  "early-input.ts",
  "keep-place.ts",
  "liff-config.ts",
  "never-kept.ts",
  "own-address.ts",
  "page-jumps.ts",
  "page-search.ts",
  "query-client.ts",
  "react-scan.ts",
  "reads.ts",
  "request-error.ts",
  "root-head.ts",
  "signed-out.ts",
  "start-guards.ts",
  "storage.browser.ts",
  "store.ts",
  "try-again.ts",
  "web-config.ts",
  "web-port.ts",
]);

function mayHave(app: string, name: string) {
  if (name === CN) {
    return [...screens, UI].includes(app);
  }
  return FOR_SCREENS.has(name) ? screens.includes(app) : app !== UI;
}

async function neededBy(app: string, shared: Map<string, string>) {
  const found = await Promise.all([
    scan(`${app}/{src,e2e}/**/*.{ts,tsx,astro}`),
    scan(`${app}/vite.config.ts`),
  ]);
  const files = found.flat();
  const texts = await Promise.all(files.map(async (file) => textOf(file)));
  const needed = new Set(
    [...shared.keys()].filter(
      (name) =>
        mayHave(app, name) &&
        (files.includes(`${app}/src/lib/${name}`) ||
          texts.some((text) => imports(text, name))),
    ),
  );
  for (const name of needed) {
    for (const other of shared.keys()) {
      if (imports(shared.get(name) ?? "", other)) {
        needed.add(other);
      }
    }
  }
  return needed;
}

async function copies() {
  const [all, apps, ui] = await Promise.all([
    readdir(FOLDER),
    scan("apps/*/package.json"),
    scan(`${UI}/package.json`),
  ]);
  const names = all.filter((name) => name.endsWith(".ts"));
  const shared = new Map(
    await Promise.all(
      names.map(
        async (name) =>
          [name, await Bun.file(path.join(FOLDER, name)).text()] as const,
      ),
    ),
  );
  const found = await Promise.all(
    [...apps, ...ui].map(async (manifest) => {
      const app = path.dirname(manifest);
      const needed = await neededBy(app, shared);
      return Promise.all(
        [...needed].map(async (name) => {
          const file = `${app}/src/lib/${name}`;
          const text = shared.get(name) ?? "";
          const wanted = name === CN ? await withStyleNames(text, app) : text;
          const old = await textOf(file);
          return { file, wanted, old, isWrong: old !== wanted };
        }),
      );
    }),
  );
  return found.flat().filter(({ isWrong }) => isWrong);
}

export async function sharedProblems() {
  const wrong = await copies();
  return wrong.map(
    ({ file }) =>
      `${file}: Run bun run fix. jigo writes this file, the same in every app. Put what is special in another file.`,
  );
}

export async function repairShared() {
  const wrong = await copies();
  await Promise.all(
    wrong.map(async ({ file, wanted, old }) => {
      if (!(await isLink(file))) {
        await mkdir(path.dirname(file), { recursive: true });
        await replace(file, wanted);
        if (old !== "") {
          console.error(
            `${file}: Replaced, because jigo writes this file. If it held your own code, get it back from Git and put it in another file.`,
          );
        }
      }
    }),
  );
}
