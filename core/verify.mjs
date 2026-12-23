import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import {
  SKILLS,
  agentsLinkProblems,
  appSkills,
  code,
  emptySections,
  executable,
  frontmatterProblems,
  headings,
  hostLinkProblems,
  links,
  sharedSkill,
} from "./app-skill.mjs";
import { BROKEN, bare, keyOf, memberName, parse, walk } from "./source.mjs";

const SHARED = sharedSkill("verify");
const SECTIONS = ["Launch", "Doctor", "Drive", "Evidence", "Cleanup"];
const FEATURE_SECTIONS = ["Pages", "Sub-features", "How to get to it", "Driving it", "Gotchas"];
const COMMANDS = ["up", "doctor", "down"];
const LAUNCHER = new Set(["up", "status", "doctor", "down"]);
const RUN = /scripts\/app\.mjs[ \t]+["']?([^\s`'";&|()<>]+)/g;
const FOLDERS = new Set(["features", "references", "scripts"]);

function extraCommands(text) {
  return code(text).flatMap((span) =>
    [...span.matchAll(RUN)].map(([, command]) => command).filter((command) => !LAUNCHER.has(command)),
  );
}

function markdownFiles(root, dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath.slice(root.length + 1), entry.name));
}

function reachable(root, start, files) {
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file) || !files.has(file)) continue;
    seen.add(file);
    queue.push(...links(dirname(file), readFileSync(join(root, file), "utf8")));
  }
  return seen;
}

const sectionProblems = (text) => emptySections(text).map((section) => `Write something under ## ${section}.`);

function scriptProblems(root, file, find) {
  const { program, broken } = parse(file, readFileSync(join(root, file), "utf8"));
  if (broken) return [BROKEN];
  const nodes = [];
  walk(program, (node) => nodes.push(node));
  return find(nodes);
}

function commandProblems(nodes) {
  const named = new Set(
    nodes.flatMap((node) => {
      if (node.type === "Literal") return [node.value];
      return node.type === "Property" ? [keyOf(node)] : [];
    }),
  );
  const missing = [...LAUNCHER].filter((command) => !named.has(command));
  return missing.length > 0 ? [`Add the missing commands: ${missing.join(", ")}.`] : [];
}

const isListening = (node) => node.type === "CallExpression" && memberName(bare(node.callee)) === "listen";
const listenProblems = (nodes) =>
  nodes.some(isListening) ? [] : ["Serve the signed-in origin from here; this script never listens."];

function skillProblems(root, name) {
  const dir = join(SKILLS, name);
  const found = [];
  const report = (file, message) => found.push(`${file}: ${message}`);
  const skill = join(dir, "SKILL.md");
  if (!existsSync(join(root, skill))) return [`${skill}: Add the skill file.`];
  const text = readFileSync(join(root, skill), "utf8");
  const sections = headings(text, 2);
  if (sections.join("\n") !== SECTIONS.join("\n"))
    report(skill, `Use exactly ${SECTIONS.map((section) => `## ${section}`).join(", ")}, in that order.`);
  for (const message of [...frontmatterProblems(text, name), ...sectionProblems(text)]) report(skill, message);
  const targets = links(dir, text);
  if (!targets.includes(SHARED))
    report(
      skill,
      `Link the shared [verify](../../../${SHARED}) skill where jigo installs it; .claude/skills/verify only exists after install.`,
    );
  for (const command of COMMANDS)
    if (!new RegExp(`scripts/app\\.mjs ${command}(?![\\w-])`).test(text))
      report(skill, `Show how to run \`scripts/app.mjs ${command}\`.`);
  const launcher = join(dir, "scripts", "app.mjs");
  if (!existsSync(join(root, launcher))) report(launcher, "Add the launcher with up, status, doctor and down.");
  else if (!executable(join(root, launcher))) report(launcher, "Make the launcher executable.");
  if (existsSync(join(root, launcher)))
    for (const message of scriptProblems(root, launcher, commandProblems)) report(launcher, message);
  const proxy = join(dir, "scripts", "proxy.mjs");
  if (!existsSync(join(root, proxy))) report(proxy, "Serve the signed-in origin from scripts/proxy.mjs.");
  else for (const message of scriptProblems(root, proxy, listenProblems)) report(proxy, message);
  for (const file of [
    skill,
    ...markdownFiles(root, join(dir, "features")),
    ...markdownFiles(root, join(dir, "references")),
  ])
    for (const command of new Set(extraCommands(readFileSync(join(root, file), "utf8"))))
      report(
        file,
        `Drop \`scripts/app.mjs ${command}\`; the launcher has only up, status, doctor and down, so move the rest into a helper in scripts/.`,
      );
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true }))
    if (entry.name !== "SKILL.md" && !FOLDERS.has(entry.name))
      report(join(dir, entry.name), "Move this into features/, references/ or scripts/.");
  const index = join(dir, "features", "index.md");
  if (!existsSync(join(root, index))) report(index, "Add the feature map index.");
  else if (!targets.includes(index)) report(skill, "Link features/index.md.");
  const features = markdownFiles(root, join(dir, "features"));
  const linked = reachable(root, index, new Set(features));
  for (const file of features) {
    if (!linked.has(file))
      report(file, "Link this file from features/index.md or from the feature file it belongs to.");
    if (file === index) continue;
    const parts = relative(join(dir, "features"), file).split(sep);
    if (parts.length === 1) {
      report(file, "Move it to features/<app>/<flow>.md, or to references/ when it has no screen to test.");
      continue;
    }
    if (parts.length > 3) report(file, "Move it to features/<app>/<flow>/<step>.md, the deepest a step file goes.");
    if (parts.length === 3 && !features.includes(`${dirname(file)}.md`))
      report(file, `Add ${dirname(file)}.md, the flow this step belongs to, or move the step into its flow's folder.`);
    if (parts.length !== 2) continue;
    const feature = readFileSync(join(root, file), "utf8");
    if (headings(feature, 1).length !== 1) report(file, "Start with one # title.");
    if (headings(feature, 2).join("\n") !== FEATURE_SECTIONS.join("\n"))
      report(file, `Use exactly ${FEATURE_SECTIONS.map((section) => `## ${section}`).join(", ")}, in that order.`);
    for (const message of sectionProblems(feature)) report(file, message);
  }
  found.push(...hostLinkProblems(root, name), ...agentsLinkProblems(root, name));
  return found;
}

export const verifySkillProblems = (root) => appSkills(root, "verify-").flatMap((name) => skillProblems(root, name));
