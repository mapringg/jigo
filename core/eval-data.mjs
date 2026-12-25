import { createHash } from "node:crypto";

const DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
export const MIN_TRIALS = 3;

export const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
export const isText = (value) => typeof value === "string" && value.trim() !== "";
export const quoted = (ids) => `${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}`;

export const questionHash = (question) => createHash("sha256").update(JSON.stringify(question)).digest("hex");

function isDate(value) {
  if (!isText(value) || !DATE.test(value) || Number.isNaN(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  return new Date(day).toISOString().startsWith(day);
}

const RESULT = [
  ["hash", isText, 'its "hash", the SHA-256 of its JSON'],
  ["passRate", (value) => Number.isFinite(value) && value >= 0 && value <= 1, 'a "passRate" from 0 to 1'],
  [
    "trials",
    (value) => Number.isInteger(value) && value >= MIN_TRIALS,
    `at least ${MIN_TRIALS} "trials", because fewer cannot tell a real loss from luck: run it again, then approve the new results`,
  ],
  ["approvedAt", isDate, 'an "approvedAt" date, such as "2026-01-31"'],
];

export function questionProblems(data) {
  if (!isObject(data) || !Array.isArray(data.cases) || data.cases.length === 0)
    return ['Write an object whose "cases" is a list with at least one question.'];
  const ids = data.cases.map((item) => item?.id);
  const unnamed = ids.findIndex((id) => !isText(id));
  if (unnamed !== -1) return [`Give question ${unnamed + 1} in "cases" an "id", as text that is not empty.`];
  const repeated = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  return repeated.length > 0 ? [`Give each question its own "id"; used more than once: ${quoted(repeated)}.`] : [];
}

export function shapeProblems(data, name) {
  if (!isObject(data)) return ["Write the approved results as one JSON object."];
  const found = [];
  if (data.name !== name) found.push(`Set "name" to "${name}", the name of the eval.`);
  if (!isText(data.model)) found.push('Set "model" to the model that answered.');
  if (!isObject(data.questions))
    return [...found, 'Set "questions" to an object with the results of each question id.'];
  for (const [key, passes, wanted] of RESULT) {
    const wrong = Object.entries(data.questions)
      .filter(([, result]) => !passes(result?.[key]))
      .map(([id]) => id);
    if (wrong.length > 0) found.push(`Give each question ${wanted}; wrong or missing for ${quoted(wrong)}.`);
  }
  return found;
}

export function matchProblems(approved, questions, name) {
  const results = new Map(Object.entries(approved.questions));
  const ids = new Set(questions.cases.map(({ id }) => id));
  const stale = questions.cases.filter((item) => results.get(item.id)?.hash !== questionHash(item)).map(({ id }) => id);
  const extra = [...results.keys()].filter((id) => !ids.has(id));
  return [
    ...(stale.length > 0
      ? [
          `These questions are new or changed since the approval: ${quoted(stale)}; run evals:${name} on them, then approve the new results.`,
        ]
      : []),
    ...(extra.length > 0 ? [`Delete the results of questions that no longer exist: ${quoted(extra)}.`] : []),
  ];
}
