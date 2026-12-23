import { diff } from "node:util";

import { applyText, squash } from "../core/parity-list.mjs";

const COMMON = 3;
const DIFF_LIMIT = 5000;
const FAILURES = [
  "something went wrong",
  "internal server error",
  "application error",
  "page could not be found",
  "the parity run refused",
];

const cellText = (cell) => squash(cell).replaceAll(/[\\|¶]/g, String.raw`\$&`);

export function partText(part) {
  if (typeof part === "string") {
    if (/\S\t/.test(part)) throw new Error("has tabs between values; return a table as rows of cells, so blanks count");
    return squash(part);
  }
  const isTable =
    Array.isArray(part) && part.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string"));
  if (!isTable) throw new Error("is neither a text nor rows of cells");
  return squash(part.map((row) => (row.length === 0 ? "||" : `| ${row.map(cellText).join(" | ")} |`)).join(" ¶ "));
}

const isEmpty = (text) => !/[^|¶\s]/.test(text);

export function shownError(part, errors) {
  const shown = [part].flat(2).map((text) => squash(text).toLowerCase());
  return [...errors, ...FAILURES].find((error) => shown.some((text) => text.includes(squash(error).toLowerCase())));
}

function applied(text, side, rules, used) {
  let result = text;
  for (const { id, text: rule } of rules) {
    if (rule.side !== "both" && rule.side !== side) continue;
    const next = applyText(result, rule);
    if (next !== result) used.add(id);
    result = next;
  }
  return result;
}

export function comparePart(readings, decisions = []) {
  const noData = decisions.find(({ kind }) => kind === "no-data");
  const rules = decisions.filter(({ kind }) => kind !== "no-data");
  if (readings.every(({ old, new: next }) => isEmpty(old) && isEmpty(next)))
    return noData
      ? { verdict: "empty", why: `${noData.id}: ${noData.reason}` }
      : { verdict: "different", why: "both apps are empty, which proves nothing; choose an input with data" };
  if (noData) {
    const differences = readings.filter(({ old, new: next }) => old !== next);
    return { verdict: "different", why: `there is data now, so remove ${noData.id}`, differences };
  }
  const used = new Set();
  const differences = readings
    .map(({ input, old, new: next }) => ({
      input,
      old: applied(old, "old", rules, used),
      new: applied(next, "new", rules, used),
    }))
    .filter((reading) => reading.old !== reading.new);
  const unused = rules.filter(({ id }) => !used.has(id)).map(({ id }) => id);
  if (unused.length > 0)
    return { verdict: "different", why: `remove ${unused.join(", ")}, which changes nothing here`, differences };
  if (differences.length > 0) return { verdict: "different", why: "the texts differ", differences };
  if (rules.length === 0) return { verdict: "same" };
  return {
    verdict: "accepted",
    why: rules.map(({ id, reason, decided }) => `${id}: ${reason} (${decided})`).join("; "),
  };
}

function controlProblem(name, state, readings) {
  const counts = readings.map(({ input, old, new: next }) => ({
    input,
    old: old.filter((control) => control === name).length,
    new: next.filter((control) => control === name).length,
  }));
  const seen = ["old", "new"].filter((side) => counts.some((count) => count[side] > 0));
  if (state === undefined) return `"${name}" is in the ${seen.join(" and the ")} app, but not in the list`;
  if (seen.length === 0) return `"${name}" was not seen in either app; read what hides it, or fix its name`;
  if (state === "pending")
    return seen.includes("new") ? `"${name}" is in the new app, so set it to "ported" or a decision` : null;
  if (state !== "ported") return seen.length === 2 ? `"${name}" is in both apps, so set it to "ported"` : null;
  const uneven = counts.filter((count) => count.old !== count.new);
  if (uneven.length === 0) return null;
  const places = uneven.map(
    ({ input, old, new: next }) => `${old} in the old and ${next} in the new app${input && ` for ${input}`}`,
  );
  return `"${name}" is ported, but there are ${places.join(", ")}`;
}

export function compareControls(controls, readings) {
  const listed = "none" in controls ? {} : controls;
  const names = new Set([...Object.keys(listed), ...readings.flatMap(({ old, new: next }) => [...old, ...next])]);
  const problems = [...names]
    .map((name) => controlProblem(name, Object.hasOwn(listed, name) ? listed[name] : undefined, readings))
    .filter(Boolean);
  if (problems.length > 0) return { verdict: "different", why: problems.join("; ") };
  const pending = Object.keys(listed).filter((name) => listed[name] === "pending");
  return pending.length > 0 ? { verdict: "pending", why: pending.join(", ") } : { verdict: "same" };
}

function steps(old, next) {
  let start = 0;
  while (start < Math.min(old.length, next.length) && old[start] === next[start]) start += 1;
  let end = 0;
  while (end < Math.min(old.length, next.length) - start && old.at(-1 - end) === next.at(-1 - end)) end += 1;
  const [left, right] = [old, next].map((words) => words.slice(start, words.length - end));
  const middle =
    left.length + right.length > DIFF_LIMIT
      ? [...left.map((word) => [1, word]), ...right.map((word) => [-1, word])]
      : diff(left, right);
  const equal = (words) => words.map((word) => [0, word]);
  return [...equal(old.slice(0, start)), ...middle, ...equal(old.slice(old.length - end))];
}

export function changes(old, next) {
  const all = steps(old.split(" "), next.split(" "));
  const groups = [];
  for (const [at, [kind]] of all.entries())
    if (kind !== 0) {
      const last = groups.at(-1);
      if (last && at - last.end <= 2 * COMMON) last.end = at + 1;
      else groups.push({ start: at, end: at + 1 });
    }
  return groups.map(({ start, end }) => {
    const near = all.slice(Math.max(0, start - COMMON), end + COMMON);
    const side = (left) =>
      near
        .filter(([kind]) => kind !== left)
        .map(([, word]) => word)
        .join(" ");
    return { old: side(-1), new: side(1) };
  });
}
