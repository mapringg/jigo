import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const GIT_WORKFLOW = "jigo no longer gates Git commands; agents push, branch and merge as the repo's CI allows.";
const CI_RUNS = "CI runs lint and the tests on every PR.";
const renamed = (id) => `jigo renamed it to ${id}.`;
const linted = (id) => `jigo lint covers it as ${id}.`;
const MERGED = "jigo merged its release checks into no-manual-releases.";
const CI_COVERS = "CI runs it on every PR.";

export const RENAMED = new Map([
  ["agent-doc-budget", "no-oversized-agent-docs"],
  ["navigation-before-done", "no-untested-navigation"],
  ["api-rebuild-after-routes", "no-stale-api-types"],
  ["verify-user-visible", "no-unverified-ui"],
  ["migrations-only-add", "no-destructive-migrations"],
  ["catalog-versions", "no-uncataloged-versions"],
  ["deploy-uses-reusable-workflow", "no-inline-deploy-jobs"],
  ["checks-on-office-runner", "no-hosted-runners"],
  ["office-runner", "no-hosted-runners"],
]);

export const JIGO_OWN = new Set([
  "no-hand-version",
  "no-version-set",
  "no-version-edit",
  "no-hand-publish",
  "no-hand-tag",
  "no-tag-push",
  "no-hand-release",
  "format-before-done",
  "knip-before-done",
  "dupes-before-done",
]);

export const RETIRED = new Map([
  ["no-force-push", GIT_WORKFLOW],
  ["no-push-default-branch", GIT_WORKFLOW],
  ["no-merge-into-branch", GIT_WORKFLOW],
  ["branch-name", GIT_WORKFLOW],
  ["no-ratchet-override", GIT_WORKFLOW],
  ["lint-before-done", CI_RUNS],
  ["test-before-done", CI_RUNS],
  ...[...RENAMED].map(([id, next]) => [id, renamed(next)]),
  ["bangkok-day", linted("jigo/no-utc-day-slice")],
  ["keep-each-set-cookie", linted("jigo/no-joined-set-cookie")],
  ["liff-token-in-memory", linted("jigo/no-stored-liff-token")],
  ["mobile-flashlist", linted("jigo/no-flatlist")],
  ["mobile-uncontrolled-inputs", linted("jigo/no-controlled-inputs")],
  ["web-e2e-stable-locators", linted("jigo/no-unawaited-navigation")],
  ["no-hand-version", MERGED],
  ["no-version-set", MERGED],
  ["no-version-edit", "The release workflow sets the version itself."],
  ["no-hand-publish", MERGED],
  ["no-hand-tag", MERGED],
  ["no-tag-push", MERGED],
  ["no-hand-release", MERGED],
  ["format-before-done", CI_COVERS],
  ["knip-before-done", CI_COVERS],
  ["dupes-before-done", CI_COVERS],
]);

const OFFICE = /^\s*runs-on:\s*\[?\s*["']?office["']?\s*\]?\s*(?:#.*)?$/m;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const BUILT = /^(?:\.\/)?(?:dist|build|out|lib)\//;
const SCRIPT = /^(?!.*\.test\.)[^.].*\.(?:mjs|cjs|js|ts|sh)$/;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? {};
  } catch {
    return {};
  }
}

export const manifest = (root) => readJson(join(root, "package.json"));

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function list(root, dir) {
  try {
    return readdirSync(join(root, dir), { withFileTypes: true });
  } catch {
    return [];
  }
}

function workspaces(root) {
  return ["apps", "packages"].flatMap((group) =>
    list(root, group)
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${group}/${entry.name}`),
  );
}

function builtTypes(value, key = "") {
  if (typeof value === "string") return ["types", "typings"].includes(key) && BUILT.test(value);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([name, inner]) => builtTypes(inner, name));
}

function apiPackage(root) {
  const api = readJson(join(root, "apps", "api", "package.json"));
  const { exports, types, typings } = api;
  if (!api.name || !api.scripts?.build || !builtTypes({ exports, types, typings })) return null;
  const consumed = workspaces(root)
    .filter((dir) => dir !== "apps/api")
    .some((dir) => {
      const { dependencies, devDependencies } = readJson(join(root, dir, "package.json"));
      return { ...dependencies, ...devDependencies }[api.name] !== undefined;
    });
  return consumed ? api.name : null;
}

function verifyScripts(root) {
  const skills = join(".claude", "skills");
  return list(root, skills)
    .filter((entry) => entry.name.startsWith("verify-") && (entry.isDirectory() || entry.isSymbolicLink()))
    .flatMap((entry) =>
      list(root, join(skills, entry.name, "scripts"))
        .filter((file) => file.isFile() && SCRIPT.test(file.name))
        .map((file) => ({ skill: entry.name, path: `.claude/skills/${entry.name}/scripts/${file.name}` })),
    )
    .toSorted((a, b) => a.path.localeCompare(b.path));
}

function parityScripts(root) {
  return list(root, join(".claude", "skills"))
    .filter((entry) => entry.name.startsWith("parity-") && entry.isDirectory())
    .map((entry) => `.claude/skills/${entry.name}/scripts/parity.mjs`)
    .filter((path) => existsSync(join(root, path)))
    .toSorted();
}

function migrationDirs(root) {
  return ["", ...workspaces(root)]
    .flatMap((dir) => ["drizzle", "migrations"].map((name) => (dir ? `${dir}/${name}` : name)))
    .filter((dir) => existsSync(join(root, dir, "meta", "_journal.json")));
}

function hasCatalog(root) {
  try {
    return /^catalogs?:/m.test(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"));
  } catch {
    return false;
  }
}

function defaultBranch(root) {
  const head = git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])?.trim();
  if (head) return head;
  return ["main", "develop", "master"]
    .map((name) => `refs/remotes/origin/${name}`)
    .find((ref) => git(root, ["rev-parse", "--verify", "--quiet", ref]) !== null);
}

function workflowTexts(root) {
  const ref = defaultBranch(root);
  if (ref) {
    const names = (git(root, ["ls-tree", "--name-only", ref, ".github/workflows/"]) ?? "").split("\n");
    return names.filter((name) => WORKFLOW.test(name)).map((name) => git(root, ["show", `${ref}:${name}`]) ?? "");
  }
  return list(root, join(".github", "workflows"))
    .filter((entry) => WORKFLOW.test(`.github/workflows/${entry.name}`))
    .map((entry) => readFileSync(join(root, ".github", "workflows", entry.name), "utf8"));
}

export const SHIPS_WHEN = {
  "no-oversized-agent-docs": "always",
  "no-untested-navigation": "package.json has a test:navigation script",
  "no-stale-api-types": "another workspace package depends on apps/api's built types",
  "no-unverified-ui": "a .claude/skills/verify-*/scripts/ script exists",
  "no-unproven-parity": "a .claude/skills/parity-*/scripts/parity.mjs script exists",
  "no-destructive-migrations": "a drizzle migrations folder with meta/_journal.json exists",
  "no-uncataloged-versions": "pnpm-workspace.yaml has a catalog",
  "no-inline-deploy-jobs": ".github/workflows/deploy.yml exists",
  "no-hosted-runners": "the default branch's workflows use runs-on: office",
};

export function detect(root) {
  const api = apiPackage(root);
  const scripts = verifyScripts(root);
  const [parity] = parityScripts(root);
  const migrations = migrationDirs(root);
  const found = new Map([["no-oversized-agent-docs", {}]]);
  const navigation = manifest(root).scripts?.["test:navigation"];
  if (navigation)
    found.set("no-untested-navigation", {
      app: /--app[=\s]+["']?(?:\.\/)?([^\s"'/]+(?:\/[^\s"'/]+)*)/.exec(navigation)?.[1],
    });
  if (api) found.set("no-stale-api-types", { api });
  if (scripts.length > 0) found.set("no-unverified-ui", { scripts });
  if (parity) found.set("no-unproven-parity", { parity });
  if (migrations.length > 0) found.set("no-destructive-migrations", { migrations });
  if (hasCatalog(root)) found.set("no-uncataloged-versions", {});
  if (existsSync(join(root, ".github", "workflows", "deploy.yml"))) found.set("no-inline-deploy-jobs", {});
  if (workflowTexts(root).some((text) => OFFICE.test(text))) found.set("no-hosted-runners", {});
  return found;
}

function replaceAll(value, from, to) {
  if (typeof value === "string") return value.replaceAll(from, to);
  if (Array.isArray(value)) return value.map((item) => replaceAll(item, from, to));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceAll(item, from, to)]));
}

export function customize(check, facts) {
  if (check.id === "no-untested-navigation" && facts.app && facts.app !== "apps/web")
    return replaceAll(check, "apps/web/", `${facts.app}/`);
  if (check.id === "no-stale-api-types" && facts.api !== "api")
    return replaceAll(check, "pnpm --filter api build", `pnpm --filter ${facts.api} build`);
  if (check.id === "no-unverified-ui") {
    const launchers = facts.scripts.filter(({ path }) => path.endsWith("/scripts/app.mjs"));
    const scripts = launchers.length > 0 ? launchers : facts.scripts;
    const [first] = scripts;
    const skills = [...new Set(scripts.map(({ skill }) => skill))].join(" or ");
    const named = replaceAll(check, "verify-app skill", `${skills} skill`);
    const run = first.path.endsWith(".sh") ? "sh" : "node";
    const template = ".claude/skills/verify-app/scripts/app.mjs";
    const used = replaceAll(replaceAll(named, `node ${template}`, `${run} ${first.path}`), template, first.path);
    const commands = scripts.flatMap(({ path }) =>
      path.endsWith(".sh") ? [path, `sh ${path}`, `bash ${path}`] : [path, `node ${path}`],
    );
    return { ...used, require: { ...used.require, commands } };
  }
  if (check.id === "no-unproven-parity")
    return replaceAll(check, ".claude/skills/parity-app/scripts/parity.mjs", facts.parity);
  if (check.id === "no-destructive-migrations")
    return { ...check, scope: { ...check.scope, paths: facts.migrations.map((dir) => `${dir}/*.sql`) } };
  return check;
}

export function toRatchet({ id, kind, match, message, examples }) {
  const from = { source: "pack:jigo", quote: message };
  if (kind === "freshness") {
    const { changed, ...require } = match;
    const tests = [
      ...examples.valid.map((trace) => ({ trace, expect: "pass" })),
      ...examples.invalid.map((trace) => ({ trace, expect: "fail" })),
    ];
    return { id, kind, from, level: "enforce", when: { changed }, require, message, tests };
  }
  const { paths, line, command } = match;
  const check = line ? { line: { pattern: line } } : { command };
  const tests = examples.invalid.length + examples.valid.length > 0 ? { tests: examples } : {};
  return { id, kind, from, level: "enforce", scope: { paths }, check, message, ...tests };
}
