import { describe } from "../typescript/plugin/paths.mjs";

const STAGES = ["porting", "done"];
const KINDS = ["design", "old-bug", "owner", "no-data"];
const SIDES = ["old", "new", "both"];
const KEYS = ["stage", "old", "apps", "outside", "refused", "failing", "errors", "items", "decisions", "keep"];
const ID = /^[a-z\d]+(?:-[a-z\d]+)*$/;
const SHA = /^[\da-f]{40}$/;
const HOST = /^(?!-)[a-z\d-]+(?:\.[a-z\d-]+)+$/;
const FIGMA = /^https:\/\/www\.figma\.com\/\S+[?&]node-id=\d+[-:]\d+/;
const CODE_LINE = /^([\w.-]+):([^\s:]+):(\d+)(?:-(\d+))?$/;
const FIELDS = {
  ported: ["id", "status", "app", "old", "new", "inputs", "parts", "controls"],
  cut: ["id", "status", "app", "old", "decision"],
  new: ["id", "status", "app", "new", "decision"],
  pending: ["id", "status", "app", "old"],
};

const CALL = /^[A-Z]+ \/[^\s?]*$/;
const DYNAMIC = /\[|\{|\/[:$*]/;

const SLOT = /\{number\}|\{word\}/g;
const SLOTS = {
  "{number}": String.raw`\d(?:[\d.,:]{0,20}\d)?`,
  "{word}": String.raw`[\p{L}\p{M}]{1,40}`,
};
const BEFORE = String.raw`(?<![\p{L}\p{M}\p{N}]|\d[.,:])`;
const AFTER = String.raw`(?![\p{L}\p{M}\p{N}]|[.,:]\d)`;
const BEFORE_NUMBER = String.raw`(?<!\d (?=\d{3}(?!\d)))`;
const AFTER_NUMBER = String.raw`(?! \d{3}(?!\d))`;

export const squash = (text) => text.replaceAll(/\s+/gu, " ").trim();
export const inputsOf = ({ inputs, old, new: next }) => Object.entries(inputs ?? { "": { old, new: next } });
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

const slots = (template) => template.match(SLOT) ?? [];

function textProblems({ side, find, replace }) {
  if (!isText(find) || typeof replace !== "string") return ["Write find and replace as text."];
  if ([find, replace].some((text) => /[{}]/.test(text.replaceAll(SLOT, ""))))
    return ["Use only {number} and {word} in braces; everything else is exact text."];
  if (find.replaceAll(SLOT, "").trim() === "") return ["Include exact text in find beside {number} or {word}."];
  const left = slots(find);
  const isReused = slots(replace).every((slot) => {
    const at = left.indexOf(slot);
    return at !== -1 && left.splice(at, 1).length === 1;
  });
  if (!isReused) return ["Use in replace only the slots that find has, each as often as find does."];
  if (side === "both" && left.length > 0)
    return ["Keep every slot of find in replace when side is both, or two different values would look the same."];
  return squash(find) === squash(replace) ? ["Make replace differ from find."] : [];
}

export function applyText(text, { find, replace }) {
  const exact = squash(find);
  const names = slots(exact);
  const body = exact
    .split(SLOT)
    .map((part) => RegExp.escape(part))
    .reduce((all, part, at) => `${all}(${SLOTS[names[at - 1]]})${part}`);
  const before = [
    [/^[\p{L}\p{M}\p{N}{]/u, BEFORE],
    [/^(?:\d|\{number\})/, BEFORE_NUMBER],
  ];
  const after = [
    [/[\p{L}\p{M}\p{N}}]$/u, AFTER],
    [/(?:\d|\{number\})$/, AFTER_NUMBER],
  ];
  const edge = (rules) => rules.map(([when, rule]) => (when.test(exact) ? rule : "")).join("");
  const filled = text.replaceAll(new RegExp(`${edge(before)}${body}${edge(after)}`, "gu"), (_, ...groups) => {
    const values = names.map((name, at) => ({ name, value: groups[at] }));
    return replace.replaceAll(SLOT, (slot) => {
      const at = values.findIndex(({ name }) => name === slot);
      return values.splice(at, 1)[0].value;
    });
  });
  return squash(filled);
}

const isKnown = (decisions, id) => typeof id === "string" && Object.hasOwn(decisions, id);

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
    if (!repo || !Object.hasOwn(list.old, repo) || Number(end ?? start) < Number(start) || Number(start) < 1)
      found.push(
        "Set source to the old code as <repo>:<path>:<line> or <repo>:<path>:<first>-<last>, with a repo from old.",
      );
  }
  if (text === undefined) return found;
  if (kind === "no-data") return [...found, "Remove text; a no-data decision only explains an empty part."];
  const shape = keyProblems(text, ["side", "find", "replace"]);
  if (shape.length > 0) return [...found, ...shape.map((message) => `In text: ${message}`)];
  if (!SIDES.includes(text.side)) found.push(`Set text.side to one of ${quoted(SIDES)}.`);
  found.push(...textProblems(text));
  return found;
}

function segmentPattern(segment) {
  if (segment.startsWith("[[...")) return "(?:/.*)?";
  if (/^(?:\[\.\.\.|\{\.\.\.|\*|\$$|:\w+[*+]$)/.test(segment)) return "/.+";
  const [, rule = "[^/]+", optional] = /^:\w+(?:\{(.*)\})?(\?)?$/.exec(segment) ?? [null, null];
  if (rule !== null) return optional ? `(?:/(?:${rule}))?` : `/(?:${rule})`;
  const pieces = segment.split(/\[[^\]]+\]|:\w+(?:\{[^}]*\})?|\{[^}]+\}|\$\w+/);
  return `/${pieces.map((piece) => RegExp.escape(piece)).join("[^/]+")}`;
}

function isAddressOf(path, page) {
  const [route] = path.split("?");
  const [start, ...segments] = page.replace(/\?\w.*$/, "").split(/\/(?![^{]*\})/);
  const method = start === "ALL " ? "(?!ALL )[A-Z]+ " : RegExp.escape(start);
  const isMoving = /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(route);
  if (isMoving || DYNAMIC.test(route)) return false;
  try {
    return new RegExp(`^${method}${segments.map(segmentPattern).join("")}${start === "" ? "/?" : ""}$`).test(route);
  } catch {
    return false;
  }
}

function inputProblems(item) {
  const pages = [item.old, item.new];
  if (!pages.every(isText)) return [];
  if (!("inputs" in item) && pages.some((page) => page.startsWith("ALL ")))
    return ['Add inputs with the method to read, as { "<name>": { "old": "GET /order", "new": "GET /orders" } }.'];
  if (!("inputs" in item))
    return pages.some((page) => DYNAMIC.test(page))
      ? ['Add inputs, with real addresses to read, as { "<name>": { "old": "/order/1", "new": "/orders/1" } }.']
      : [];
  if (!isObject(item.inputs) || Object.keys(item.inputs).length === 0) return ["Name at least one input in inputs."];
  return Object.entries(item.inputs).flatMap(([name, input]) => {
    const found = keyProblems(input, ["old", "new"]);
    if (!isText(name)) found.push("Give it a name.");
    if (found.length === 0)
      for (const side of ["old", "new"])
        if (!isText(input[side]) || !isAddressOf(input[side], item[side]))
          found.push(`Set ${side} to a real address of ${item[side]}, without placeholders.`);
    return found.map((message) => `Input "${name}": ${message}`);
  });
}

function portedProblems(item, { decisions, stage, isPage }) {
  const found = inputProblems(item);
  if (isObject(item.parts) && "controls" in item.parts)
    found.push('Rename the part "controls"; the run uses that name.');
  const known = (id) => isKnown(decisions, id);
  if (!isObject(item.parts) || Object.keys(item.parts).length === 0)
    return [...found, "List in parts every part to compare, each with the ids of its decisions or []."];
  if (!Object.keys(item.parts).every(isText)) found.push("Give every part a name.");
  for (const [part, ids] of Object.entries(item.parts)) {
    if (!Array.isArray(ids) || !ids.every(isText) || new Set(ids).size !== ids.length) {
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
  if ("none" in item.controls && (item.controls.none !== "ported" || Object.keys(item.controls).length > 1))
    found.push('Use only "none": "ported" for a page without controls.');
  if (!Object.keys(item.controls).every(isText)) found.push("Give every control a name.");
  for (const [control, state] of Object.entries(item.controls)) {
    if (state === "pending" && stage === "done")
      found.push(`Port or cut the control "${control}" before stage is done.`);
    if (!["ported", "pending"].includes(state) && !known(state))
      found.push(`Set the control "${control}" to "ported", "pending" or a decision id.`);
  }
  return found;
}

function itemProblems(item, context) {
  const fields = typeof item?.status === "string" && Object.hasOwn(FIELDS, item.status) ? FIELDS[item.status] : null;
  if (!fields) return [`Set status to one of ${quoted(Object.keys(FIELDS))}.`];
  const found = keyProblems(item, fields, ["inputs", "controls"]);
  if (found.length > 0) return found;
  if (typeof item.id !== "string" || !ID.test(item.id)) found.push("Write the id in kebab-case.");
  if (!context.apps.includes(item.app)) found.push(`Set app to one of apps: ${quoted(context.apps)}.`);
  for (const side of ["old", "new"])
    if (fields.includes(side) && !isText(item[side])) found.push(`Set ${side} to its page or its method and path.`);
  if (fields.includes("decision") && !isKnown(context.decisions, item.decision))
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

export const apiApps = (root, apps) =>
  Array.isArray(apps) ? apps.filter((app) => isText(app) && describe(`apps/${app}/x/y`, root).kind === "hono") : [];

export function listProblems(list, { apis = [], today = new Date().toISOString().slice(0, 10) } = {}) {
  const shape = keyProblems(list, KEYS);
  if (shape.length > 0) return shape;
  const { stage, old, apps, outside, refused, failing, errors, items, decisions, keep } = list;
  const found = [];
  if (!STAGES.includes(stage)) found.push(`Set stage to one of ${quoted(STAGES)}.`);
  if (
    !isObject(old) ||
    Object.keys(old).length === 0 ||
    !Object.entries(old).every(([repo, sha]) => isText(repo) && isText(sha) && SHA.test(sha))
  )
    found.push("Pin in old each old repository to a full commit, as { <repo>: <40-character sha> }.");
  if (!Array.isArray(apps) || apps.length === 0 || !apps.every(isText))
    found.push("List in apps the folders in apps/ that replace the old app.");
  for (const [name, hosts, use] of [
    ["outside", outside, "the run may reach"],
    ["refused", refused, "that stay refused without harm to the result"],
  ])
    if (!isObject(hosts) || !Object.entries(hosts).every(([host, why]) => HOST.test(host) && isText(why)))
      found.push(`List in ${name} only full host names ${use}, each with the reason, or use {}.`);
  if (!isObject(failing) || !Object.entries(failing).every(([call, why]) => CALL.test(call) && isText(why)))
    found.push('List in failing only requests that may fail, as "GET /api/session", each with the reason, or use {}.');
  if (isObject(outside) && isObject(refused) && Object.keys(refused).some((host) => Object.hasOwn(outside, host)))
    found.push("Name each host in outside or in refused, not in both.");
  if (!Array.isArray(errors) || errors.length === 0 || !errors.every(isText))
    found.push("List in errors every text the apps show when something fails, from their code.");
  if (!Array.isArray(items) || items.length === 0) found.push("List every old and new page or route in items.");
  if (!isObject(decisions)) found.push("Use an object for decisions.");
  if (!isObject(keep)) found.push("Use an object for keep.");
  if (found.length > 0) return found;
  const context = { stage, apps, apis, decisions };
  for (const [index, item] of items.entries())
    found.push(
      ...itemProblems(item, context).map(
        (message) => `items[${index}]${isText(item?.id) ? ` ${item.id}` : ""}: ${message}`,
      ),
    );
  found.push(
    ...repeats(items, "id", (item) => (isText(item?.id) ? item.id : undefined)),
    ...repeats(items, "new page or route", (item) =>
      isText(item?.new) && isText(item.app) ? `${item.app} ${item.new}` : undefined,
    ),
  );
  const used = usedDecisions(items);
  for (const [id, decision] of Object.entries(decisions)) {
    if (!ID.test(id) || ["ported", "pending"].includes(id))
      found.push(`decisions "${id}": Write the id in kebab-case.`);
    found.push(...decisionProblems(decision, list, today).map((message) => `decisions "${id}": ${message}`));
    if (!used.has(id)) found.push(`decisions "${id}": Remove it; no item uses it.`);
  }
  if (!Object.keys(keep).every(isText)) found.push("Give every result in keep a name.");
  for (const [result, file] of Object.entries(keep))
    if (file !== null && !isText(file))
      found.push(`keep "${result}": Name the test that keeps it, or null until it exists.`);
    else if (file === null && stage === "done")
      found.push(`keep "${result}": Move it into a test before stage is done.`);
  if (stage === "done" && Object.keys(keep).length === 0)
    found.push("List in keep the results worth keeping, each with its test, before stage is done.");
  return found;
}
