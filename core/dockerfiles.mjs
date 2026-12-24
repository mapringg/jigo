import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join, posix } from "node:path";

import { statOf } from "./files.mjs";
import { git } from "./git.mjs";

const DOCKERFILE = /(?:^|\/)(?:(?:docker|container)file(?:[._-][\w.-]+)?|[\w.-]+\.(?:docker|container)file)$/i;
const NOT_DOCKERFILE =
  /\.(?:dockerignore|containerignore|md|txt|j2|jinja2?|tmpl|tpl|template|erb|ejs|hbs|bak|orig|json|ya?ml|toml|lock)$/i;
const CODE = /(?:^|\/)(?!Dockerfile\.|Containerfile\.)[^/]+\.(?:[cm]?[jt]sx?|sh|py|go|rs)$/;
const DIRECTIVE = /^#\s*(\w+)\s*=\s*(\S+)\s*$/;
const OFFICIAL_SYNTAX = /^(?:docker\.io\/)?docker\/dockerfile(?::|@|$)/;
const HEREDOC = /(?:^|\s)\d*<<(-?)([^\s<]*)/g;
const UNCLEAR = /[$*?[\]\\"'`<>{}%]|^[a-z][a-z\d+.-]*:\/\/|^[\w.-]+@[\w.-]+:|(?:^|\/)\.(?:\.|git)(?:\/|$)/i;
const WRITERS =
  /^(?:\.github\/.+\.ya?ml|(?:.*\/)?scripts\/.+\.(?:[cm]?[jt]s|py)|(?:.*\/)?(?:\.gitlab-ci\.yml|jenkinsfile|cloudbuild\.ya?ml|.+\.sh|\.gitignore|makefile|justfile|taskfile\.ya?ml|package\.json|\.?mise\.toml))$/i;
const BUILDS = /^(?:\.github\/.+|(?:.*\/)?(?:docker-)?compose(?:[.-][\w.-]+)?)\.ya?ml$/;
const CONTEXT = /\bcontext:\s*["']?([\w./-]+)["']?\s*(?:#.*)?$/gm;
const BUILD_COMMAND = /\bdocker\s+(?:buildx\s+)?build\s.*\s["']?([\w./-]+)["']?\s*$/gm;
const TEMPORARY_BUILD = /^\.?(?:config\/)?goreleaser\.ya?ml$/;
const SCRIPT = /(?:^|\/)scripts\/.+\.(?:[cm]?[jt]s|py)$/i;
const SCRIPT_WRITES = /\b(?:writeFile|createWriteStream|copyFile|cpSync|mkdir|open\(.*["']w)/;
const WRITES = />|\b(?:tee|touch|mkdir|cp|mv|ln|rsync|curl|wget|tar|zip|unzip|clone)\b|\s-o\s|--out|\bpath:/;

function directives(lines) {
  const found = new Map();
  for (const line of lines) {
    const [, name, value] = DIRECTIVE.exec(line.trim()) ?? [];
    if (!name) break;
    found.set(name.toLowerCase(), value);
  }
  return found;
}

function instructions(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const settings = directives(lines);
  if (settings.has("syntax") && !OFFICIAL_SYNTAX.test(settings.get("syntax"))) return [];
  const continued = settings.get("escape") === "`" ? /`[ \t]*$/ : /\\[ \t]*$/;
  const found = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*(?:#|$)/.test(lines[index])) continue;
    const line = index + 1;
    let whole = lines[index];
    while (continued.test(whole) && index + 1 < lines.length) {
      index += 1;
      if (!/^\s*(?:#|$)/.test(lines[index])) whole = whole.replace(continued, "") + lines[index];
    }
    const [, name, rest] = /^\s*([a-z]+)\s+(.*)$/is.exec(whole) ?? [];
    if (!name) continue;
    if (/^(?:run|copy|add|onbuild)$/i.test(name))
      for (const [, tabbed, word] of rest.matchAll(HEREDOC)) {
        const end = word.replace(/["'\\]/g, "");
        if (!end) continue;
        const last = lines.findIndex((body, at) => at > index && (tabbed ? body.replace(/^\t+/, "") : body) === end);
        if (last === -1) return [];
        index = last;
      }
    found.push({ line, name: name.toUpperCase(), rest: rest.trim() });
  }
  return found;
}

function wordsOf(rest) {
  if (!rest.startsWith("[")) return rest.split(/\s+/);
  try {
    return JSON.parse(rest);
  } catch {
    return [];
  }
}

function sourcesOf(text) {
  const found = [];
  for (const { line, name, rest } of instructions(text)) {
    if (name !== "COPY" && name !== "ADD") continue;
    const flags = /^(?:--\S+\s+)*/.exec(rest)[0];
    if (/--from\b/.test(flags)) continue;
    for (const word of wordsOf(rest.slice(flags.length)).slice(0, -1)) {
      if (typeof word !== "string" || UNCLEAR.test(word)) continue;
      const path = posix.normalize(word).replace(/^\/+|\/+$/g, "");
      if (path && path !== ".") found.push({ line, name, path });
    }
  }
  return found;
}

const inside = (folder, path) => (folder ? `${folder}/${path}` : path);

function contextsOf(paths, named) {
  const found = new Map();
  for (const path of paths)
    for (const entry of named.get(basename(path)) ?? [])
      if (entry === path || entry.endsWith(`/${path}`)) {
        const folder = entry.slice(0, -path.length - 1);
        found.set(folder, (found.get(folder) ?? 0) + 1);
      }
  return [...found].filter(([, count]) => count * 2 > paths.size).map(([folder]) => folder);
}

function isIgnored(root, paths) {
  const input = paths.flatMap((path) => [path, `${path}/`, `${path}/file`]).join("\0");
  const { status } = spawnSync("git", ["check-ignore", "--no-index", "-z", "--stdin"], { cwd: root, input });
  return status !== 1;
}

function mentions(text, name) {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1))
    if (!/[\w-]/.test(text[at - 1] ?? " ") && !/[\w-]/.test(text[at + name.length] ?? " ")) return true;
  return false;
}

function makesFiles(file) {
  if (file.endsWith(".gitignore")) return /^\s*[^\s!#]/;
  return SCRIPT.test(file) ? SCRIPT_WRITES : WRITES;
}

function isWritten(writers, path) {
  return writers.some(({ file, text }) => {
    const makes = makesFiles(file);
    return text
      .split("\n")
      .some(
        (line) => (makes.test(line) && mentions(line, basename(path))) || (makes === WRITES && mentions(line, path)),
      );
  });
}

function buildsGenerated(root, builds, entries) {
  const folders = builds.flatMap(({ file, text }) =>
    [...text.matchAll(CONTEXT), ...text.matchAll(BUILD_COMMAND)].map(([, folder]) =>
      posix.join(file.startsWith(".github/") ? "." : posix.dirname(file), folder).replace(/\/+$/, ""),
    ),
  );
  const missing = folders.filter((folder) => !/^\.{0,2}(?:\/|$)/.test(folder) && !entries.has(folder));
  return missing.length > 0 && isIgnored(root, missing);
}

export function dockerfileProblems(root) {
  const files = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean);
  const dockerfiles = files.filter((file) => DOCKERFILE.test(file) && !NOT_DOCKERFILE.test(file) && !CODE.test(file));
  if (dockerfiles.length === 0) return [];
  const read = (file) => (statOf(root, file)?.isFile() ? readFileSync(join(root, file), "utf8") : "");
  const readAll = (pattern) => files.filter((file) => pattern.test(file)).map((file) => ({ file, text: read(file) }));
  const tracked = new Set(files);
  const entries = new Set(files);
  for (const file of files)
    for (let folder = posix.dirname(file); folder !== "."; folder = posix.dirname(folder)) entries.add(folder);
  const isUnder = (path) => path.split("/").some((_, index, parts) => tracked.has(parts.slice(0, index + 1).join("/")));
  if (files.some((file) => TEMPORARY_BUILD.test(file)) || buildsGenerated(root, readAll(BUILDS), entries)) return [];
  const named = Map.groupBy(entries, (entry) => basename(entry));
  let writers;
  const found = [];
  for (const file of dockerfiles) {
    const sources = sourcesOf(read(file));
    const paths = new Set(sources.map(({ path }) => path));
    const contexts = contextsOf(paths, named);
    if (contexts.length === 0) continue;
    for (const { line, name, path } of sources) {
      const places = contexts.map((folder) => inside(folder, path));
      if (places.some((place) => entries.has(place) || isUnder(place)) || isIgnored(root, places)) continue;
      writers ??= readAll(WRITERS);
      if (isWritten(writers, path)) continue;
      found.push(
        `${file}:${line}: Remove or correct ${path}; ${name} needs it, but Git has no such file or folder, so the image build fails.`,
      );
    }
  }
  return found;
}
