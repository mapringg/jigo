const STAGES = ["porting", "done"];
const KINDS = ["design", "old-bug", "owner", "no-data"];
const SIDES = ["old", "new", "both"];
const KEYS = ["stage", "old", "apps", "outside", "items", "decisions", "keep"];
const ID = /^[a-z\d]+(?:-[a-z\d]+)*$/;
const SHA = /^[\da-f]{40}$/;
const HOST = /^(?!-)[a-z\d-]+(?:\.[a-z\d-]+)+$/;
const FIGMA = /^https:\/\/www\.figma\.com\/\S+[?&]node-id=\d+[-:]\d+/;
const CODE_LINE = /^([\w.-]+):([^\s:]+):(\d+)(?:-(\d+))?$/;
const FIELDS = {
  ported: ["id", "status", "app", "old", "new", "parts", "controls"],
  cut: ["id", "status", "app", "old", "decision"],
  new: ["id", "status", "app", "new", "decision"],
  pending: ["id", "status", "app", "old"],
};

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const quoted = (names) => names.map((name) => `"${name}"`).join(", ");

function isPastDate(value, today) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && value <= today;
}

function keyProblems(value, keys, optional = []) {
  if (!isObject(value)) return [`Use an object with ${quoted(keys)}.`];
  const missing = keys.filter((key) => !(key in value) && !optional.includes(key));
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  return [
    ...(missing.length > 0 ? [`Add ${quoted(missing)}.`] : []),
    ...(extra.length > 0 ? [`Remove ${quoted(extra)}; the only keys are ${quoted(keys)}.`] : []),
  ];
}

export function patternProblem(pattern) {
  if (!isText(pattern)) return "Write a pattern.";
  let expression;
  try {
    expression = new RegExp(pattern, "u");
  } catch (error) {
    return `Fix the pattern: ${error.message}.`;
  }
  if (expression.test("")) return "Write a pattern that cannot match empty text.";
  const bare = pattern.replaceAll(/\\[pP]\{[^}]*\}|\\[^]/gu, (escape) => (/^\\[SDWP]/.test(escape) ? "\\N" : "\\"));
  const outside = bare.replaceAll(/\[[^\]]*\]/g, "\\");
  if (bare.includes("\\N") || bare.includes("[^") || outside.includes("."))
    return "Name the characters the pattern may match; ., [^...], \\S, \\D, \\W and \\P match text nobody has read.";
  if (/[*+]|\{\d+,\}/.test(outside)) return "Give each repeat an upper limit, such as {1,9}, instead of *, + or {1,}.";
  const literal = outside.replaceAll(/\(\?(?:[:=!]|<[=!]|<\w+>)|\{[\d,]+\}|[\\()|?^$\s]/g, "");
  return literal === "" ? "Include some of the exact text that surrounds the difference." : null;
}

function decisionProblems(decision, list, today) {
  const found = keyProblems(decision, ["kind", "reason", "decided", "source", "text"], ["text"]);
  if (found.length > 0) return found;
  const { kind, reason, decided, source, text } = decision;
  if (!KINDS.includes(kind)) found.push(`Set kind to one of ${quoted(KINDS)}.`);
  if (!isText(reason)) found.push("Say why in reason.");
  if (!isPastDate(decided, today)) found.push("Set decided to the day it was decided, as YYYY-MM-DD.");
  if (!isText(source)) found.push("Name the source.");
  else if (kind === "design" && !FIGMA.test(source)) found.push("Set source to the Figma link with its node-id.");
  else if (kind === "old-bug") {
    const [, repo, , start, end] = CODE_LINE.exec(source) ?? [];
    if (!repo || !(repo in list.old) || Number(end ?? start) < Number(start) || Number(start) < 1)
      found.push(
        "Set source to the old code as <repo>:<path>:<line> or <repo>:<path>:<first>-<last>, with a repo from old.",
      );
  }
  if (text === undefined) return found;
  if (kind === "no-data") return [...found, "Remove text; a no-data decision only explains an empty part."];
  const shape = keyProblems(text, ["side", "pattern", "replacement"]);
  if (shape.length > 0) return [...found, ...shape.map((message) => `In text: ${message}`)];
  if (!SIDES.includes(text.side)) found.push(`Set text.side to one of ${quoted(SIDES)}.`);
  if (typeof text.replacement !== "string") found.push("Set text.replacement to text, or to an empty string.");
  const problem = patternProblem(text.pattern);
  if (problem) found.push(problem);
  return found;
}

function portedProblems(item, { decisions, stage, isPage }) {
  const found = [];
  const known = (id) => Object.hasOwn(decisions, id);
  if (!isObject(item.parts) || Object.keys(item.parts).length === 0)
    return ["List in parts every part to compare, each with the ids of its decisions or []."];
  for (const [part, ids] of Object.entries(item.parts)) {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) {
      found.push(`Give part "${part}" an array of different decision ids.`);
      continue;
    }
    for (const id of ids)
      if (!known(id)) found.push(`Part "${part}" names the decision "${id}", which decisions does not have.`);
      else if (decisions[id]?.kind !== "no-data" && !decisions[id]?.text)
        found.push(`Give the decision "${id}" a text, so the comparison can apply it to part "${part}".`);
  }
  if (!isPage) return "controls" in item ? [...found, "Remove controls; only pages have them."] : found;
  if (!isObject(item.controls) || Object.keys(item.controls).length === 0)
    return [
      ...found,
      'List in controls every button, menu, link and pop-up of the old page, each as "ported", "pending" or a decision id; for a page without any, add "none": "ported".',
    ];
  for (const [control, state] of Object.entries(item.controls)) {
    if (state === "pending" && stage === "done")
      found.push(`Port or cut the control "${control}" before stage is done.`);
    if (!["ported", "pending"].includes(state) && !known(state))
      found.push(`Set the control "${control}" to "ported", "pending" or a decision id.`);
  }
  return found;
}

function itemProblems(item, context) {
  const fields = Object.hasOwn(FIELDS, item?.status) ? FIELDS[item.status] : null;
  if (!fields) return [`Set status to one of ${quoted(Object.keys(FIELDS))}.`];
  const found = keyProblems(item, fields, ["controls"]);
  if (found.length > 0) return found;
  if (typeof item.id !== "string" || !ID.test(item.id)) found.push("Write the id in kebab-case.");
  if (!context.apps.includes(item.app)) found.push(`Set app to one of apps: ${quoted(context.apps)}.`);
  for (const side of ["old", "new"])
    if (fields.includes(side) && !isText(item[side])) found.push(`Set ${side} to its page or its method and path.`);
  if (fields.includes("decision") && !Object.hasOwn(context.decisions, item.decision))
    found.push("Set decision to the id of the decision that explains it.");
  if (item.status === "pending" && context.stage === "done") found.push("Port or cut it before stage is done.");
  const isPage = !context.apis.includes(item.app);
  return item.status === "ported" ? [...found, ...portedProblems(item, { ...context, isPage })] : found;
}

function repeats(items, name, keyOf) {
  const seen = new Map();
  const found = [];
  for (const [index, item] of items.entries()) {
    const key = keyOf(item);
    if (key === undefined) continue;
    if (seen.has(key)) found.push(`items[${index}]: Remove or merge it; items[${seen.get(key)}] has the same ${name}.`);
    else seen.set(key, index);
  }
  return found;
}

function usedDecisions(items) {
  return new Set(
    items.flatMap((item) => [
      item?.decision,
      ...Object.values(isObject(item?.parts) ? item.parts : {}).flat(),
      ...Object.values(isObject(item?.controls) ? item.controls : {}),
    ]),
  );
}

export function listProblems(list, { apis = [], today = new Date().toISOString().slice(0, 10) } = {}) {
  const shape = keyProblems(list, KEYS);
  if (shape.length > 0) return shape;
  const { stage, old, apps, outside, items, decisions, keep } = list;
  const found = [];
  if (!STAGES.includes(stage)) found.push(`Set stage to one of ${quoted(STAGES)}.`);
  if (!isObject(old) || Object.keys(old).length === 0 || Object.values(old).some((sha) => !SHA.test(sha)))
    found.push("Pin in old each old repository to a full commit, as { <repo>: <40-character sha> }.");
  if (!Array.isArray(apps) || apps.length === 0 || !apps.every(isText))
    found.push("List in apps the folders in apps/ that replace the old app.");
  if (!isObject(outside) || !Object.entries(outside).every(([host, why]) => HOST.test(host) && isText(why)))
    found.push("List in outside only full host names the run may reach, each with the reason, or use {}.");
  if (!Array.isArray(items) || items.length === 0) found.push("List every old and new page or route in items.");
  if (!isObject(decisions)) found.push("Use an object for decisions.");
  if (!isObject(keep)) found.push("Use an object for keep.");
  if (found.length > 0) return found;
  const context = { stage, apps, apis, decisions };
  for (const [index, item] of items.entries())
    found.push(
      ...itemProblems(item, context).map((message) => `items[${index}]${item?.id ? ` ${item.id}` : ""}: ${message}`),
    );
  found.push(
    ...repeats(items, "id", (item) => item?.id),
    ...repeats(items, "new page or route", (item) => (item?.new ? `${item.app} ${item.new}` : undefined)),
  );
  const used = usedDecisions(items);
  for (const [id, decision] of Object.entries(decisions)) {
    if (!ID.test(id) || ["ported", "pending"].includes(id))
      found.push(`decisions "${id}": Write the id in kebab-case.`);
    found.push(...decisionProblems(decision, list, today).map((message) => `decisions "${id}": ${message}`));
    if (!used.has(id)) found.push(`decisions "${id}": Remove it; no item uses it.`);
  }
  for (const [result, file] of Object.entries(keep))
    if (file !== null && !isText(file))
      found.push(`keep "${result}": Name the test that keeps it, or null until it exists.`);
    else if (file === null && stage === "done")
      found.push(`keep "${result}": Move it into a test before stage is done.`);
  if (stage === "done" && Object.keys(keep).length === 0)
    found.push("List in keep the results worth keeping, each with its test, before stage is done.");
  return found;
}
