import path from "node:path";

import { asManifest } from "./same-files.ts";

const MAX_BYTES = 4000;
const PLACE =
  /^README\.md$|^(?:\.claude\/)?skills\/(?:(?!verify-)[^/]+\/.+|verify-[^/]+\/(?:SKILL|deploy|evals))\.md$/u;
const START = "mise install\nbun install\nbun run app up";
const PARTS = ["Launch", "Drive", "Traps", "Evidence", "Cleanup"];
const CODE = /^```.*\n(?<block>[^]*?)^```|`(?<span>[^`\n]+)`/gmu;
const LINK = /\]\((?!\w+:|#)(?<link>[^)#\s]+)/gu;
const SCRIPT =
  /\bbun run (?:--filter \S+ )?(?<name>[a-z][\w:-]*)(?![\w:./<*-])/gu;
const PATH = /^[\w.@$*-]+(?:\/[\w.@$*-]+)*$/u;
const SOURCE = /\.(?:tsx?|mjs|astro|sh|py)$/u;

const all = (pattern: RegExp, text: string) =>
  [...text.matchAll(pattern)].map(
    ({ groups }) => Object.values(groups ?? {}).find(Boolean) ?? "",
  );

async function scriptsIn(files: string[]) {
  const manifests = await Promise.all(
    files
      .filter((file) => path.basename(file) === "package.json")
      .map(async (file) => asManifest(await Bun.file(file).json())),
  );
  return new Set(
    manifests.flatMap(({ scripts }) => Object.keys(asManifest(scripts))),
  );
}

async function lostFiles(code: string, files: string[]) {
  const folders = new Set(files.map((file) => /^.+?(?=\/)/u.exec(file)?.[0]));
  const lost = code
    .split(/[\s"'=,;()|]+/u)
    .map((word) => word.replace(/^(?:\.|#)\//u, "").replace(/[/:.]+$/u, ""))
    .filter((word) => {
      const [top = "", ...rest] = word.split("/");
      const isOurs = rest.length > 0 ? folders.has(top) : SOURCE.test(word);
      const place = new Bun.Glob(`{**/,}${word}{/**,}`);
      return (
        isOurs && PATH.test(word) && !files.some((file) => place.match(file))
      );
    });
  const { stdout } = await Bun.$`git check-ignore -- ${lost}`.quiet().nothrow();
  const made = new Set(stdout.toString().split("\n"));
  return lost.filter((name) => !made.has(name));
}

async function lostLinks(file: string, text: string) {
  const links = await Promise.all(
    all(LINK, text).map(async (link) =>
      (await Bun.file(path.join(path.dirname(file), link)).exists())
        ? []
        : [link],
    ),
  );
  return links.flat();
}

function readmeProblems(text: string, hasApp: boolean) {
  const [commands, wanted] = hasApp
    ? [START, START.replaceAll("\n", ", ")]
    : ["(?:[^\n]+\n?){1,3}", "at most three commands"];
  const shape = new RegExp(
    `^# [^\n]+\n\n[^\n]{1,160}\n\n## Quick start\n\n\`{3}sh\n${commands}\n\`{3}\n$`,
    "u",
  );
  return shape.test(text)
    ? []
    : [
        `Write only the project's name, one sentence that says what it is, and "## Quick start" with ${wanted}.`,
      ];
}

function skillProblems(name: string, text: string) {
  const isStart = new RegExp(
    `^---\nname: ${RegExp.escape(name)}\ndescription: \\S.*\n---\n`,
    "u",
  ).test(text);
  const parts = all(/^## (?<part>.+)$/gmu, text);
  const wanted = PARTS.filter(
    (part, index) => index < 2 || parts.includes(part),
  );
  return [
    ...(isStart
      ? []
      : [
          `Start it with ---, name: ${name}, description: <when to use it>, and ---.`,
        ]),
    ...(name.startsWith("verify-") && parts.join(",") !== wanted.join(",")
      ? [
          `Use only these headings, in this order: ${PARTS.join(", ")}. Launch and Drive are always there. It has: ${parts.join(", ")}.`,
        ]
      : []),
  ];
}

export async function markdownProblems(files: string[]) {
  const scripts = await scriptsIn(files);
  const hasApp = scripts.has("app");
  const problems = await Promise.all(
    files
      .filter((file) => file.endsWith(".md"))
      .map(async (file) => {
        if (!PLACE.test(file)) {
          return [
            `${file}: Delete it. Turn each fact into a check, a clear name in the code, or a line in the skill it belongs to.`,
          ];
        }
        const text = await Bun.file(file).text();
        const code = all(CODE, text).join("\n");
        const [name, folder = ""] = file.split("/").toReversed();
        const size = Buffer.byteLength(text);
        const lost = [
          ...(await lostLinks(file, text)),
          ...all(SCRIPT, code)
            .filter((script) => hasApp && !scripts.has(script))
            .map((script) => `bun run ${script}`),
          ...(await lostFiles(code, files)),
        ];
        return [
          ...(file === "README.md" ? readmeProblems(text, hasApp) : []),
          ...(name === "SKILL.md" ? skillProblems(folder, text) : []),
          ...(size > MAX_BYTES
            ? [`Cut it to ${MAX_BYTES} bytes. It has ${size}.`]
            : []),
          ...[...new Set(lost)].map(
            (each) =>
              `This project has no ${each}. Correct the name or delete it.`,
          ),
        ].map((problem) => `${file}: ${problem}`);
      }),
  );
  return problems.flat();
}
