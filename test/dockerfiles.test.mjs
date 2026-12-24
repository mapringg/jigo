import { deepEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { symlinkSync, writeFileSync } from "node:fs";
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
    [`COPY apps/api/pat\\\nches ./`],
  ])
    deepEqual(problems(t, text), [message(line, gone, name)], text);
  deepEqual(problems(t, "COPY one two ./"), [message(4, "one"), message(4, "two")]);
  deepEqual(dockerfileProblems(repo(t, { [FILE]: `# escape=\`\n${START}COPY apps/api/src \`\n  ${gone} ./` })), [
    message(5, gone),
  ]);
  for (const file of [
    "Dockerfile",
    "Dockerfile.prod",
    "Dockerfile.go",
    "Dockerfile-api",
    "docker/api.Dockerfile",
    "Containerfile",
  ])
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
    "COPY .git ./.git",
    "COPY .git/HEAD ./",
    'COPY "gone file" ./',
    "COPY <<EOF /app/config\nCOPY gone ./\nEOF",
    "COPY <<-'ONE' <<TWO /app/\nCOPY gone ./\n\tONE\nCOPY gone ./\nTWO",
    "RUN <<EOF\nCOPY gone ./\nEOF",
    "RUN <<EOF\n\tEOF\nCOPY gone ./\nEOF",
    "RUN <<EOF\nCOPY gone ./",
    "RUN <<\\EOF\nCOPY gone ./\nEOF",
    "RUN <<'END-OF'\nCOPY gone ./\nEND-OF",
    "RUN <<'1'\nCOPY gone ./\n1",
    "ONBUILD RUN <<EOF\nCOPY gone ./\nEOF",
    "COPY apps/api/sr\\\nc ./",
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

test("a root source is reported even when another folder has one with the same name", (t) => {
  deepEqual(problems(t, "COPY patches ./patches", { "apps/web/patches/a.patch": "" }), [message(4, "patches")]);
  const root = tree(t, { "pnpm-lock.yaml": "", "apps/api/package.json": "{}", "apps/api/src/a.ts": "" });
  initRepo(root);
  writeFileSync(join(root, FILE), `${START}COPY apps/api/src ./src\n`);
  deepEqual(dockerfileProblems(root), [message(2, "package.json")]);
});

test("a context that a build makes is left alone", (t) => {
  const text = "FROM node\nCOPY package.json pnpm-lock.yaml ./\nCOPY main.js ./\n";
  const at = (file, build) => dockerfileProblems(repo(t, { Dockerfile: text, ".gitignore": "dist\n", [file]: build }));
  deepEqual(at(".github/workflows/ci.yml", "      context: ./dist\n"), []);
  deepEqual(at("compose.yaml", "    build:\n      context: dist\n"), []);
  deepEqual(at(".github/workflows/ci.yml", "run: docker build -t a -f Dockerfile dist\n"), []);
  deepEqual(at(".goreleaser.yaml", "version: 2\n"), []);
  deepEqual(at(".github/workflows/ci.yml", "      context: .\n"), [message(3, "main.js", "COPY", "Dockerfile")]);
  deepEqual(at(".github/workflows/ci.yml", "      context: ci/lint\n"), [message(3, "main.js", "COPY", "Dockerfile")]);
});

test("a source that is ignored, made by a script, or inside a link or submodule is left alone", (t) => {
  for (const ignore of ["dist", "dist/", "apps/api/dist/*", "/apps/*/dist"])
    deepEqual(problems(t, "COPY apps/api/dist ./dist", { ".gitignore": `${ignore}\n` }), [], ignore);
  deepEqual(problems(t, "COPY apps/api/dist ./dist", { "apps/api/.gitignore": "dist\n" }), []);
  for (const [file, text] of [
    [".github/workflows/ci.yml", "run: echo 1 > version.txt\n"],
    ["mise.toml", 'run = "git rev-parse HEAD > version.txt"\n'],
    [".gitignore", "**/version.txt/*.ts\n"],
    [".gitlab-ci.yml", "script: poetry export --output version.txt\n"],
    ["scripts/version.mjs", 'writeFileSync("version.txt", commit);\n'],
    ["scripts/build.sh", "cd apps/api && cp a version.txt\n"],
    ["package.json", '{ "scripts": { "build": "node make.mjs apps/api/version.txt" } }'],
  ])
    deepEqual(problems(t, "COPY apps/api/version.txt ./", { [file]: text }), [], file);
  deepEqual(problems(t, "COPY apps/api/version.txt ./", { ".github/workflows/ci.yml": "run: cat version.txt\n" }), [
    message(4, "apps/api/version.txt"),
  ]);

  deepEqual(problems(t, "COPY apps/api/patches ./", { ".gitignore": "# patches\n.yarn/*\n!.yarn/patches\n" }), [
    message(4, "apps/api/patches"),
  ]);
  deepEqual(problems(t, "COPY rapid ./", { "package.json": '{ "dependencies": { "rapidjson": "1" } }' }), [
    message(4, "rapid"),
  ]);

  const linked = repo(t, { [FILE]: `${START}COPY vendor/lib/a ./\nCOPY module/a ./` });
  symlinkSync("../elsewhere", join(linked, "vendor"));
  symlinkSync("apps", join(linked, "acme.sh"));
  symlinkSync("loop.sh", join(linked, "loop.sh"));
  symlinkSync("apps", join(linked, "x.Dockerfile"));
  execFileSync("git", ["update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},module`], { cwd: linked });
  deepEqual(dockerfileProblems(linked), []);
});

test("a tracked file counts even when it is ignored, and so does a new file that is not", (t) => {
  const text = `${START}COPY apps/api/kept.env apps/web/package.json ./\nCOPY gone ./`;
  const root = repo(t, { [FILE]: text, "apps/api/kept.env": "", ".gitignore": "*.env\n" });
  execFileSync("git", ["add", "-f", "apps/api/kept.env"], { cwd: root });
  deepEqual(dockerfileProblems(root), [message(5, "gone")]);
});
