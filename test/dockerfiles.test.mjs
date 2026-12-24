import { deepEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { dockerfileProblems } from "../core/dockerfiles.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const FILE = "apps/api/Dockerfile";
const REPO = {
  "package.json": "{}",
  "pnpm-lock.yaml": "",
  "apps/api/package.json": "{}",
  "apps/api/src/app.ts": "",
  "apps/web/package.json": "{}",
};
const START = "FROM node:26\nCOPY package.json pnpm-lock.yaml ./\nCOPY apps/api/package.json ./apps/api/\n";
const message = (line, path, name = "COPY", file = FILE) =>
  `${file}:${line}: Remove or correct ${path}; ${name} needs it, but Git has no such file or folder, so the image build fails.`;

function repo(t, files) {
  const root = tree(t, { ...REPO, ...files });
  initRepo(root);
  return root;
}
const problems = (t, text, files = {}) => dockerfileProblems(repo(t, { [FILE]: START + text, ...files }));

test("a source that Git does not have is reported, whatever the form", (t) => {
  const gone = "apps/api/patches";
  for (const [text, line = 4, name = "COPY"] of [
    [`COPY ${gone} ./${gone}/`],
    [`COPY ./${gone}/ ./${gone}/`],
    [`COPY /${gone} ./`],
    [`copy ${gone} ./`],
    [`ADD ${gone} ./`, 4, "ADD"],
    [`COPY --link --chown=node:node ${gone} ./`],
    [`COPY apps/api/src ${gone} ./`],
    [`COPY ["apps/api/src", "${gone}", "./"]`],
    [`COPY apps/api/src \\\n  # patches\n\n  ${gone} \\\n  ./`],
    [`RUN cat <<EOF > a\nCOPY other ./\nEOF\nCOPY ${gone} ./`, 7],
    [`# note\r\nCOPY ${gone} ./\r`, 5],
    [`COPY *.json $EXTRA ${gone} ./`],
  ])
    deepEqual(problems(t, text), [message(line, gone, name)], text);
  deepEqual(problems(t, "COPY one two ./"), [message(4, "one"), message(4, "two")]);
  deepEqual(dockerfileProblems(repo(t, { [FILE]: `# escape=\`\n${START}COPY apps/api/src \`\n  ${gone} ./` })), [
    message(5, gone),
  ]);
  for (const file of ["Dockerfile", "Dockerfile.prod", "docker/api.Dockerfile", "Containerfile"])
    deepEqual(
      dockerfileProblems(repo(t, { [file]: `${START}COPY ${gone} ./` })),
      [message(4, gone, "COPY", file)],
      file,
    );
});

test("sources that exist, or that the repo cannot settle, are left alone", (t) => {
  for (const text of [
    "COPY . .",
    "COPY apps/api ./apps/api",
    "COPY --from=build /out ./",
    "COPY --chown=node --from=build /out ./",
    "COPY --from=nginx:1 /etc/nginx ./",
    "COPY gone* ./",
    "COPY gone/[ab] ./",
    "ARG DIR=gone\nCOPY $DIR ./\nCOPY ${DIR}/a ./",
    "ADD https://example.com/a.tar.gz ./",
    "ADD git@github.com:a/b.git ./",
    "COPY ../gone ./",
    'COPY "gone file" ./',
    "COPY <<EOF /app/config\nCOPY gone ./\nEOF",
    "COPY <<-'ONE' <<TWO /app/\nCOPY gone ./\n\tONE\nCOPY gone ./\nTWO",
    "RUN <<EOF\nCOPY gone ./\nEOF",
    "RUN <<EOF\nCOPY gone ./",
    "RUN echo a \\\n  COPY gone ./",
    "# COPY gone ./",
    "ONBUILD COPY gone ./",
    'COPY ["gone", "./"',
    "COPY [1, 2]",
  ])
    deepEqual(problems(t, text), [], text);
  deepEqual(dockerfileProblems(repo(t, { [FILE]: `# syntax=example/custom:1\n${START}COPY gone ./` })), []);
  deepEqual(problems(t, "COPY apps/web/package.json ./", { ".dockerignore": "apps/web\n" }), []);
  for (const file of ["Dockerfile.dockerignore", "Dockerfile.tmpl", "dockerfile.mjs", "docs/Dockerfile.md"])
    deepEqual(dockerfileProblems(repo(t, { [file]: `${START}COPY gone ./` })), [], file);
});

test("a build context that is not the root is recognised, and an unknown one is left alone", (t) => {
  const service = {
    "services/a/package.json": "{}",
    "services/a/requirements.txt": "",
    "services/a/src/main.py": "",
  };
  const text = "FROM python\nCOPY package.json requirements.txt ./\nCOPY src ./src\n";
  const at = (file, extra = "") => dockerfileProblems(repo(t, { ...service, [file]: text + extra }));
  for (const file of ["services/a/Dockerfile", "docker/Dockerfile"]) {
    deepEqual(at(file), [], file);
    deepEqual(at(file, "COPY gone ./"), [message(4, "gone", "COPY", file)], file);
  }
  for (const unknown of [
    "COPY gone ./",
    "COPY package.json ./\nCOPY gone ./",
    "COPY a b c package.json pnpm-lock.yaml ./",
  ])
    deepEqual(dockerfileProblems(repo(t, { [FILE]: `FROM node\n${unknown}` })), [], unknown);
});

test("a source that is ignored, made by a script, or inside a link or submodule is left alone", (t) => {
  for (const ignore of ["dist", "dist/", "apps/api/dist/*", "/apps/*/dist"])
    deepEqual(problems(t, "COPY apps/api/dist ./dist", { ".gitignore": `${ignore}\n` }), [], ignore);
  deepEqual(problems(t, "COPY apps/api/dist ./dist", { "apps/api/.gitignore": "dist\n" }), []);
  for (const [file, text] of [
    [".github/workflows/ci.yml", "run: echo 1 > version.txt\n"],
    ["scripts/build.sh", "cd apps/api && cp a version.txt\n"],
    ["package.json", '{ "scripts": { "build": "node make.mjs apps/api/version.txt" } }'],
  ])
    deepEqual(problems(t, "COPY apps/api/version.txt ./", { [file]: text }), [], file);
  deepEqual(problems(t, "COPY apps/api/version.txt ./", { ".github/workflows/ci.yml": "run: cat version.txt\n" }), [
    message(4, "apps/api/version.txt"),
  ]);

  const linked = repo(t, { [FILE]: `${START}COPY vendor/lib/a ./\nCOPY module/a ./` });
  symlinkSync("../elsewhere", join(linked, "vendor"));
  execFileSync("git", ["update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},module`], { cwd: linked });
  deepEqual(dockerfileProblems(linked), []);
});

test("a tracked file counts even when it is ignored, and so does a new file that is not", (t) => {
  const text = `${START}COPY apps/api/kept.env apps/web/package.json ./\nCOPY gone ./`;
  const root = repo(t, { [FILE]: text, "apps/api/kept.env": "", ".gitignore": "*.env\n" });
  execFileSync("git", ["add", "-f", "apps/api/kept.env"], { cwd: root });
  deepEqual(dockerfileProblems(root), [message(5, "gone")]);
});
