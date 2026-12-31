import { createHash } from "node:crypto";

import type { Approved } from "./evals-types.ts";
import { isObject } from "./values.ts";

const DATE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/u;
export const MIN_TRIALS = 3;

export const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const quoted = (ids: readonly unknown[]) =>
  `${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}`;

export const questionHash = (question: unknown) =>
  createHash("sha256").update(JSON.stringify(question)).digest("hex");

function isDate(value: unknown) {
  if (!isText(value) || !DATE.test(value) || Number.isNaN(Date.parse(value))) {
    return false;
  }
  const day = value.slice(0, 10);
  return new Date(day).toISOString().startsWith(day);
}

const RESULT = [
  {
    key: "hash",
    passes: isText,
    wanted: 'its "hash", the SHA-256 of its JSON',
  },
  {
    key: "passRate",
    passes: (value: unknown) =>
      typeof value === "number" && value >= 0 && value <= 1,
    wanted: 'a "passRate" from 0 to 1',
  },
  {
    key: "trials",
    passes: (value: unknown) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= MIN_TRIALS,
    wanted: `at least ${MIN_TRIALS} "trials", because fewer cannot tell a real loss from luck: run it again, then approve the new results`,
  },
  {
    key: "approvedAt",
    passes: isDate,
    wanted: 'an "approvedAt" date, such as "2026-01-31"',
  },
];

type QuestionFile = { readonly cases: readonly { readonly id: string }[] };
type ApprovedFile = {
  readonly model: string;
  readonly questions: Readonly<Record<string, Approved>>;
};

export function questionProblems(data: unknown) {
  if (
    !isObject(data) ||
    !Array.isArray(data.cases) ||
    data.cases.length === 0
  ) {
    return [
      'Write an object whose "cases" is a list with at least one question.',
    ];
  }
  const ids = data.cases.map((item: unknown) =>
    isObject(item) ? item.id : undefined,
  );
  const unnamed = ids.findIndex((id) => !isText(id));
  if (unnamed !== -1) {
    return [
      `Give question ${unnamed + 1} in "cases" an "id", as text that is not empty.`,
    ];
  }
  const repeated = [
    ...new Set(ids.filter((id, index) => ids.indexOf(id) !== index)),
  ];
  return repeated.length > 0
    ? [
        `Give each question its own "id"; used more than once: ${quoted(repeated)}.`,
      ]
    : [];
}

export const isQuestionFile = (data: unknown): data is QuestionFile =>
  questionProblems(data).length === 0;

export function shapeProblems(data: unknown, name: string) {
  if (!isObject(data)) {
    return ["Write the approved results as one JSON object."];
  }
  const found: string[] = [];
  if (data.name !== name) {
    found.push(`Set "name" to "${name}", the name of the eval.`);
  }
  if (!isText(data.model)) {
    found.push('Set "model" to the model that answered.');
  }
  if (!isObject(data.questions)) {
    return [
      ...found,
      'Set "questions" to an object with the results of each question id.',
    ];
  }
  const results = Object.entries(data.questions);
  for (const { key, passes, wanted } of RESULT) {
    const wrong = results
      .filter(([, result]) => !(isObject(result) && passes(result[key])))
      .map(([id]) => id);
    if (wrong.length > 0) {
      found.push(
        `Give each question ${wanted}; wrong or missing for ${quoted(wrong)}.`,
      );
    }
  }
  return found;
}

export const isApprovedFile = (
  data: unknown,
  name: string,
): data is ApprovedFile => shapeProblems(data, name).length === 0;
