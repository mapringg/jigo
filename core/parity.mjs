import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { UI_APPS, describe } from "../typescript/plugin/paths.mjs";
import { findRoutes } from "./api-routes.mjs";
import {
  SKILLS,
  agentsLinkProblems,
  appSkills,
  emptySections,
  executable,
  frontmatterProblems,
  headings,
  hostLinkProblems,
  links,
  sharedSkill,
} from "./app-skill.mjs";
import { listFiles } from "./files.mjs";
import { git } from "./git.mjs";
import { findPages } from "./pages.mjs";
import { listProblems } from "./parity-list.mjs";
import { PROOF, isProven } from "./parity-proof.mjs";
import { manifest } from "./ratchet-checks.mjs";
import { BROKEN, bare, parse, requireParser, walk } from "./source.mjs";

const SHARED = sharedSkill("parity");
const SECTIONS = ["Run", "Safety", "Records"];
const ENTRIES = new Set(["SKILL.md", "parity.json", PROOF, "references", "scripts"]);
const RUNNER = "@mapringg/jigo/parity";
const ROUTE = /^[A-Z]+ \/\S*$/;
const KEPT = /^apps\/[^/]+\/(?:e2e\/[^/]+\.test\.ts|src\/features\/[^/]+\/(?:routes|tools)\.test\.ts)$/;

function readList(path) {
  try {
    return { list: JSON.parse(readFileSync(path, "utf8")) };
  } catch (error) {
    return { problem: `Write valid JSON: ${error.message}.` };
  }
}

function scriptProblem(root, file) {
  const { program, broken } = parse(file, readFileSync(join(root, file), "utf8"));
  if (broken) return BROKEN;
  const isImported = program.body.some(
    (node) =>
      node.type === "ImportDeclaration" &&
      node.source.value === RUNNER &&
      node.specifiers.some(({ local, imported }) => local.name === "runParity" && imported?.name === "runParity"),
  );
  let calls = 0;
  walk(program, (node) => {
    if (node.type === "CallExpression" && bare(node.callee)?.name === "runParity") calls += 1;
  });
  return isImported && calls === 1
    ? null
    : `Import { runParity } from "${RUNNER}" and call it once, so jigo reads both apps, compares them and gives the result.`;
}

function listedProblems({ app, name, places, isWhole, items }) {
  const listed = items.filter((item) => item.app === app && item.new).map((item) => item.new);
  return [
    ...places.filter((place) => !listed.includes(place)).map((place) => `Add the ${app} ${name} ${place} to items.`),
    ...listed
      .filter((place) => isWhole && !places.includes(place))
      .map((place) => `Fix the item for ${place}; apps/${app} has no such ${name}.`),
  ];
}

function appProblems(root, app, items, notes) {
  const { kind } = describe(`apps/${app}/x/y`, root);
  const files = listFiles(root);
  if (UI_APPS.has(kind)) {
    const { pages, problems } = findPages(root, { app: `apps/${app}`, kind }, files);
    if (problems.length > 0) return problems;
    return listedProblems({ app, name: "page", places: [...pages.keys()], isWhole: true, items });
  }
  const { routes, unread } = findRoutes(root, `apps/${app}`, files);
  if (unread.length > 0)
    notes.push(
      `jigo cannot read every route of apps/${app}, so check by hand that the parity list has those in ${unread.join(", ")}.`,
    );
  const unnamed = items.filter((item) => item.app === app && item.new && !ROUTE.test(item.new));
  if (unnamed.length > 0)
    return unnamed.map(({ id }) => `Write new of ${id} as a method and path, such as GET /orders.`);
  return listedProblems({ app, name: "route", places: [...routes], isWhole: unread.length === 0, items });
}

function repoProblems(root, list, notes) {
  const found = [];
  for (const app of list.apps) {
    if (!existsSync(join(root, "apps", app))) {
      found.push(`Remove "${app}" from apps; there is no apps/${app}.`);
      continue;
    }
    found.push(...appProblems(root, app, list.items, notes));
  }
  for (const [result, file] of Object.entries(list.keep))
    if (file !== null && (!KEPT.test(file) || !existsSync(join(root, file))))
      found.push(
        `keep "${result}": Name an existing end-to-end test, routes.test.ts or tools.test.ts; ${file} is not one.`,
      );
  return found;
}

function textProblems(root, name) {
  const dir = join(SKILLS, name);
  const skill = join(dir, "SKILL.md");
  if (!existsSync(join(root, skill))) return [`${skill}: Add the skill file.`];
  const text = readFileSync(join(root, skill), "utf8");
  const targets = links(dir, text);
  const command = `node .claude/skills/${name}/scripts/parity.mjs`;
  return [
    [
      headings(text, 2).join("\n") === SECTIONS.join("\n"),
      `Use exactly ${SECTIONS.map((section) => `## ${section}`).join(", ")}, in that order.`,
    ],
    [targets.includes(SHARED), `Link the shared [parity](../../../${SHARED}) skill.`],
    [targets.includes(join(dir, "parity.json")), "Link parity.json."],
    [text.includes(command), `Show how to run \`${command}\`.`],
    ...frontmatterProblems(text, name).map((message) => [false, message]),
    ...emptySections(text).map((section) => [false, `Write something under ## ${section}.`]),
  ].flatMap(([passes, message]) => (passes ? [] : [`${skill}: ${message}`]));
}

function proofProblems(root, dir, list) {
  const isOpen = list.stage !== "done" || !list.items.some(({ status }) => status === "ported");
  if (isOpen || !existsSync(join(root, dir, "scripts")) || isProven(join(root, dir), list)) return [];
  return [`Run \`node ${dir}/scripts/parity.mjs\` until all of it passes, and commit the ${PROOF} it writes.`];
}

function skillProblems(root, name, notes) {
  const dir = join(SKILLS, name);
  const found = textProblems(root, name);
  const report = (file, message) => found.push(`${file}: ${message}`);
  const script = join(dir, "scripts", "parity.mjs");
  if (existsSync(join(root, script))) {
    if (!executable(join(root, script))) report(script, "Make it executable.");
    const problem = scriptProblem(root, script);
    if (problem) report(script, problem);
  } else report(script, `Add it, and call runParity from ${RUNNER} in it.`);
  for (const entry of readdirSync(join(root, dir)))
    if (!ENTRIES.has(entry)) report(join(dir, entry), "Move this into references/ or scripts/.");
  const file = join(dir, "parity.json");
  if (existsSync(join(root, file))) {
    const { list, problem } = readList(join(root, file));
    const apps = Array.isArray(list?.apps) ? list.apps : [];
    const apis = apps.filter((app) => describe(`apps/${app}/x/y`, root).kind === "hono");
    const problems = problem ? [problem] : listProblems(list, { apis });
    const wrong =
      problems.length > 0 ? problems : [...repoProblems(root, list, notes), ...proofProblems(root, dir, list)];
    for (const message of wrong) report(file, message);
  } else report(file, "Add the list of pages, routes and decisions.");
  return [...found, ...hostLinkProblems(root, name), ...agentsLinkProblems(root, name)];
}

export function parityProblems(root, notes = []) {
  const names = appSkills(root, "parity-");
  const setting = manifest(root).jigo?.parity;
  if (setting !== undefined && typeof setting !== "boolean")
    return ['package.json: Set "jigo": { "parity" } to true or false.'];
  if (!setting)
    return names.map(
      (name) => `${join(SKILLS, name)}: Set "jigo": { "parity": true } in package.json, or delete this skill.`,
    );
  if (names.length !== 1)
    return [
      `${join(SKILLS, "parity-<app>")}: Keep exactly one parity skill while "jigo": { "parity": true } is set; this repo has ${names.length}.`,
    ];
  requireParser();
  return skillProblems(root, names[0], notes);
}

function endProblems(root, file, before) {
  if (!existsSync(join(root, file)))
    return before?.stage === "done"
      ? []
      : [`Merge it with "stage": "done" first; only then delete the comparison in a later pull request.`];
  const { list } = readList(join(root, file));
  if (!Array.isArray(list?.items) || !Array.isArray(before?.items)) return [];
  const left = list.items.map((item) => item?.old);
  const isGone = ({ old }) => {
    const at = left.indexOf(old);
    if (at !== -1) left.splice(at, 1);
    return at === -1;
  };
  return before.items
    .filter((item) => item?.old && isGone(item))
    .map((item) => `Put back the item for the old ${item.old}, and set it to "ported" or "cut"; it cannot just go.`);
}

export function parityEndProblems(root, base) {
  let files;
  let start;
  try {
    start = git(root, ["merge-base", base, "HEAD"]).trim();
    files = git(root, ["ls-tree", "-r", "--name-only", start, `${SKILLS}/`]).split("\n");
  } catch {
    return [];
  }
  return files
    .filter((file) => /^\.claude\/skills\/parity-[^/]+\/parity\.json$/.test(file))
    .flatMap((file) => {
      let before = null;
      try {
        before = JSON.parse(git(root, ["show", `${start}:${file}`]));
      } catch {}
      return endProblems(root, file, before).map((message) => `${file}: ${message}`);
    });
}
