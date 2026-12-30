import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";

import { isLink, replace, scan, textOf } from "./same-files.ts";

const FOLDER = path.join(import.meta.dirname, "shared");

async function isImported(app: string, name: string) {
  const files = await scan(`${app}/{src,e2e}/**/*.{ts,tsx,astro}`);
  const texts = await Promise.all(files.map(async (file) => textOf(file)));
  return texts.some((text) => text.includes(`"#/lib/${name}"`));
}

async function copies() {
  const [all, manifests] = await Promise.all([
    readdir(FOLDER),
    scan("apps/*/package.json"),
  ]);
  const names = all.filter((name) => name.endsWith(".ts"));
  const apps = manifests.map((file) => path.dirname(file));
  const found = await Promise.all(
    names.flatMap((name) =>
      apps.map(async (app) => {
        const file = `${app}/src/lib/${name}`;
        const [wanted, text] = await Promise.all([
          Bun.file(path.join(FOLDER, name)).text(),
          textOf(file),
        ]);
        const isNeeded = text !== "" || (await isImported(app, name));
        return { file, wanted, isWrong: isNeeded && text !== wanted };
      }),
    ),
  );
  return found.filter(({ isWrong }) => isWrong);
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
    wrong.map(async ({ file, wanted }) => {
      if (!(await isLink(file))) {
        await mkdir(path.dirname(file), { recursive: true });
        await replace(file, wanted);
      }
    }),
  );
}
