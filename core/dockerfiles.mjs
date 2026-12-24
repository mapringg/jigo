import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, posix } from "node:path";

import { git } from "./git.mjs";

const DOCKERFILE = /(?:^|\/)(?:(?:docker|container)file(?:\.[\w.-]+)?|[\w.-]+\.(?:docker|container)file)$/i;
const NOT_DOCKERFILE =
  /\.(?:dockerignore|containerignore|md|txt|j2|jinja2?|tmpl|tpl|template|erb|ejs|hbs|bak|orig|[cm]?[jt]sx?|json|ya?ml|sh|py|go|rs|toml|lock)$/i;
const DIRECTIVE = /^#\s*(\w+)\s*=\s*(\S+)\s*$/;
const OFFICIAL_SYNTAX = /^(?:docker\.io\/)?docker\/dockerfile(?::|@|$)/;
const HEREDOC = /(?:^|\s)\d*<<-?(["']?)([A-Za-z_]\w*)\1/g;
const UNCLEAR = /[$*?[\]\\"'`<>{}%]|^[a-z][a-z\d+.-]*:\/\/|^[\w.-]+@[\w.-]+:|(?:^|\/)\.\.(?:\/|$)/i;
const WRITERS =
  /^(?:\.github\/.+\.ya?ml|(?:.*\/)?(?:.+\.sh|\.gitignore|makefile|justfile|taskfile\.ya?ml|package\.json))$/i;
const WRITES = />|\b(?:tee|touch|mkdir|cp|mv|rsync|curl|wget|tar|unzip)\b|\s-o\s|\bpath:/;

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
      if (!/^\s*(?:#|$)/.test(lines[index])) whole = whole.replace(continued, " ") + lines[index];
    }
    const [, name, rest] = /^\s*([a-z]+)\s+(.*)$/is.exec(whole) ?? [];
    if (!name) continue;
    if (/^(?:run|copy|add)$/i.test(name))
      for (const [, , end] of rest.matchAll(HEREDOC)) {
        const last = lines.findIndex((body, at) => at > index && body.replace(/^\t+/, "") === end);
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

function contextsOf(paths, entries) {
  const found = new Map();
  for (const path of paths)
    for (const entry of entries)
      if (entry === path || entry.endsWith(`/${path}`)) {
        const folder = entry.slice(0, -path.length - 1);
        found.set(folder, (found.get(folder) ?? 0) + 1);
      }
  return found;
}

function isIgnored(root, paths) {
  const input = paths.flatMap((path) => [path, `${path}/`, `${path}/file`]).join("\0");
  const { status } = spawnSync("git", ["check-ignore", "--no-index", "-z", "--stdin"], { cwd: root, input });
  return status !== 1;
}

function isWritten(texts, path) {
  const name = basename(path);
  return texts.some(
    (text) => text.includes(path) || text.split("\n").some((line) => line.includes(name) && WRITES.test(line)),
  );
}

export function dockerfileProblems(root) {
  const files = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean);
  const dockerfiles = files.filter((file) => DOCKERFILE.test(file) && !NOT_DOCKERFILE.test(file));
  if (dockerfiles.length === 0) return [];
  const read = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "");
  const tracked = new Set(files);
  const entries = new Set(files);
  for (const file of files)
    for (let folder = posix.dirname(file); folder !== "."; folder = posix.dirname(folder)) entries.add(folder);
  const isUnder = (path) => path.split("/").some((_, index, parts) => tracked.has(parts.slice(0, index + 1).join("/")));
  let writers;
  const found = [];
  for (const file of dockerfiles) {
    const sources = sourcesOf(read(file));
    const paths = new Set(sources.map(({ path }) => path));
    const contexts = contextsOf(paths, entries);
    if (Math.max(0, ...contexts.values()) * 2 <= paths.size) continue;
    for (const { line, name, path } of sources) {
      const places = [...contexts.keys()].map((folder) => inside(folder, path));
      if (places.some((place) => entries.has(place) || isUnder(place)) || isIgnored(root, places)) continue;
      writers ??= files.filter((item) => WRITERS.test(item)).map(read);
      if (isWritten(writers, path)) continue;
      found.push(
        `${file}:${line}: Remove or correct ${path}; ${name} needs it, but Git has no such file or folder, so the image build fails.`,
      );
    }
  }
  return found;
}
