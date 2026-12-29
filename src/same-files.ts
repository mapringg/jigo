import { lstat, mkdir, realpath, symlink, unlink } from "node:fs/promises";
import path from "node:path";

import { foldersOf } from "./apps.ts";

export type Manifest = Record<string, unknown>;

const EDITOR = "oxc.oxc-vscode";
export const FILES: Record<string, unknown> = {
  ".vscode/settings.json": {
    "editor.codeActionsOnSave": { "source.fixAll.oxc": "always" },
    "editor.defaultFormatter": EDITOR,
    "editor.formatOnSave": true,
  },
  ".vscode/extensions.json": { recommendations: [EDITOR] },
  "t3.json": {
    $schema: "https://t3.codes/schema/t3.json",
    scripts: [
      {
        name: "Set up worktree",
        command: "bun install --frozen-lockfile",
        icon: "configure",
        runOnWorktreeCreate: true,
        async: false,
      },
    ],
  },
};

const IGNORED = [
  "node_modules",
  ".env*",
  "!.env.example",
  "*.local.toml",
  "*.pem",
  "coverage",
  "dist",
  "build",
  "out",
  "web-build",
  ".output",
  ".nitro",
  ".tanstack",
  ".astro",
  ".expo",
  ".e2e",
  "*.tsbuildinfo",
  "*.log",
  ".DS_Store",
];

const JIGO = "@mapringg/jigo";
const INSTALL: Record<string, unknown> = {
  exact: true,
  minimumReleaseAge: 86_400,
  minimumReleaseAgeExcludes: [JIGO],
};

export const asManifest = (value: unknown): Manifest =>
  Object.fromEntries(Object.entries(value ?? {}));
export async function textOf(file: string) {
  const isFile = await Bun.file(file).exists();
  return isFile ? Bun.file(file).text() : "";
}
export async function isLink(file: string) {
  try {
    const found = await lstat(file);
    return found.isSymbolicLink();
  } catch {
    return false;
  }
}
const isThere = async (file: string) => {
  try {
    await lstat(file);
    return true;
  } catch {
    return false;
  }
};
export async function scan(glob: string) {
  const files = await Array.fromAsync(new Bun.Glob(glob).scan({ dot: true }));
  return files.toSorted();
}

type Settings = {
  text: string;
  missing: string[];
  wrong: string[];
};

const written = (name: string, value: unknown) =>
  `${name} = ${JSON.stringify(value)}`;

function hasSetting(value: unknown, wanted: unknown) {
  return Array.isArray(value) && Array.isArray(wanted)
    ? wanted.every((item) => value.includes(item))
    : value === wanted;
}

function readSettings(text: string): Settings {
  const all = asManifest(Bun.TOML.parse(text));
  const install = asManifest(all.install);
  const wanted = Object.entries(INSTALL);
  const missing = wanted.filter(([name]) => !(name in install));
  const wrong = wanted.filter(
    ([name, value]) => name in install && !hasSetting(install[name], value),
  );
  return {
    text,
    missing: [
      ...("env" in all ? [] : ["env = false"]),
      ...missing.map(([name, value]) => written(name, value)),
    ],
    wrong: [
      ...("env" in all && all.env !== false ? ["env = false"] : []),
      ...wrong.map(([name, value]) => written(name, value)),
    ],
  };
}

const ENVIRONMENT = [".env*", "!.env.example"];
const HIDES_EXAMPLE = /^(?:\/|\*\*\/)?\.env(?:\*|\.\*|\.example)$/u;

function ignored(text: string) {
  const lines = text.split("\n").map((line) => line.trim());
  const example = lines.lastIndexOf("!.env.example");
  const hiding = lines.findLastIndex((line) => HIDES_EXAMPLE.test(line));
  return {
    missing: IGNORED.filter((line) => !lines.includes(line)),
    isOrdered: hiding < example,
  };
}

export async function wrongFiles() {
  const found = await Promise.all(
    Object.entries(FILES).map(async ([file, wanted]) => {
      if (!(await isThere(file))) {
        return [`${file}: Run bun run fix. It writes this file.`];
      }
      try {
        const text = await textOf(file);
        if (Bun.deepEquals(JSON.parse(text), wanted)) {
          return [];
        }
      } catch {
        return [`${file}: Write valid JSON.`];
      }
      return [
        `${file}: Make this the same as in every project. Move what is special to another place, delete the file and run bun run fix.`,
      ];
    }),
  );
  return found.flat();
}

const ignoreFiles = async () => {
  const mobile = new Set(
    foldersOf("mobile").map((app) => `apps/${app}/.gitignore`),
  );
  const files = await scan("apps/*/.gitignore");
  return files.filter((file) => !mobile.has(file));
};

type Link = { link: string; state: "right" | "missing" | "wrong" | "folder" };

async function stateOf(link: string, skill: string): Promise<Link["state"]> {
  if (!(await isThere(link))) {
    return "missing";
  }
  if (!(await isLink(link))) {
    return "folder";
  }
  try {
    const [found, wanted] = await Promise.all([
      realpath(link),
      realpath(skill),
    ]);
    return found === wanted ? "right" : "wrong";
  } catch {
    return "wrong";
  }
}

async function skillLinks(): Promise<Link[]> {
  const files = await scan(".claude/skills/*/SKILL.md");
  const skills = files.map((file) => path.dirname(file));
  return Promise.all(
    skills.flatMap((skill) =>
      [".codex", ".gemini"].map(async (agent) => {
        const link = `${agent}/skills/${path.basename(skill)}`;
        return { link, state: await stateOf(link, skill) };
      }),
    ),
  );
}

export async function settingsProblems() {
  const { missing, wrong } = readSettings(await textOf("bunfig.toml"));
  return [...missing, ...wrong].map(
    (line) =>
      `bunfig.toml: Set ${line}${line.startsWith("env") ? "" : " under [install]"}, as in every project.`,
  );
}

export async function ignoreProblems() {
  const { missing, isOrdered } = ignored(await textOf(".gitignore"));
  const extra = await ignoreFiles();
  return [
    ...(missing.length > 0
      ? [`.gitignore: Run bun run fix. It lacks ${missing.join(", ")}.`]
      : []),
    ...(missing.length === 0 && !isOrdered
      ? [
          ".gitignore: Put !.env.example after every rule that hides it, such as .env*.",
        ]
      : []),
    ...extra.map(
      (file) =>
        `${file}: Move what is special here to the root .gitignore, and delete this file.`,
    ),
  ];
}

export async function linkProblems() {
  const links = await skillLinks();
  return links
    .filter(({ state }) => state !== "right")
    .map(({ link, state }) =>
      state === "folder"
        ? `${link}: Delete this copy and run bun run fix. It must be a link to the skill in .claude/skills.`
        : `${link}: Run bun run fix. It must link to the skill in .claude/skills.`,
    );
}

function isRepaired(before: string, after: string) {
  try {
    const old = asManifest(Bun.TOML.parse(before));
    const next = asManifest(Bun.TOML.parse(after));
    const wanted = {
      env: false,
      ...old,
      install: { ...INSTALL, ...asManifest(old.install) },
    };
    return Bun.deepEquals(next, wanted);
  } catch {
    return false;
  }
}

const TABLE = /^[ \t]*\[[ \t]*install[ \t]*\][^\n]*$/mu;

export async function repairSettings() {
  const { text, missing } = readSettings(await textOf("bunfig.toml"));
  const top = missing.filter((line) => line === "env = false");
  const install = missing.filter((line) => line !== "env = false");
  const block = ["[install]", ...install].join("\n");
  const filled = TABLE.test(text)
    ? text.replace(TABLE, (header) => [header, ...install].join("\n"))
    : `${text.trimEnd()}\n\n${block}\n`;
  const next = [...top, ...(top.length > 0 ? [""] : []), filled.trimStart()];
  const result = next.join("\n");
  if (missing.length > 0 && isRepaired(text, result)) {
    await Bun.write("bunfig.toml", result);
  }
}

async function repairIgnored() {
  const text = await textOf(".gitignore");
  const { missing } = ignored(text);
  if (missing.length === 0) {
    return;
  }
  const [all = "", example = ""] = ENVIRONMENT;
  const own = text.trimEnd().split("\n");
  const last = own.findLastIndex((line) => line.trim() === all);
  const isAfter = last !== -1 && missing.includes(example);
  const first = missing.filter((line) => !isAfter || line !== example);
  const kept = isAfter ? own.toSpliced(last + 1, 0, example) : own;
  await Bun.write(
    ".gitignore",
    `${[...first, ...kept].join("\n").trimEnd()}\n`,
  );
}

export async function repairFiles() {
  await Promise.all(
    Object.entries(FILES).map(async ([file, wanted]) => {
      if (!(await isThere(file))) {
        await Bun.write(file, `${JSON.stringify(wanted, null, 2)}\n`);
      }
    }),
  );
  await repairIgnored();
}

export async function repairLinks() {
  const links = await skillLinks();
  const wrong = links.filter(({ state }) => /^(?:missing|wrong)$/u.test(state));
  await Promise.all(
    wrong.map(async ({ link, state }) => {
      await mkdir(path.dirname(link), { recursive: true });
      if (state === "wrong") {
        await unlink(link);
      }
      await symlink(`../../.claude/skills/${path.basename(link)}`, link);
    }),
  );
}
