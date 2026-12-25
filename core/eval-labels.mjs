import { isObject, isText, questionHash, questionProblems, quoted } from "./eval-data.mjs";

export const HELD_OUT = "-held-out";
const MIN_LABELS = 20;
const MIN_OF_EACH = 5;
export const MIN_AGREEMENT = 0.8;

const inOrder = (_, value) =>
  isObject(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value;

export const labelCounts = ({ cases }) => ({
  failures: cases.filter(({ pass }) => !pass).length,
  passes: cases.filter(({ pass }) => pass).length,
});

export function labelProblems(data, questions) {
  const problems = questionProblems(data);
  if (problems.length > 0) return problems;
  const ids = new Set(questions.map(({ id }) => id));
  const wrong = (passes) => data.cases.filter((label) => !passes(label)).map(({ id }) => id);
  const found = [
    [wrong(({ question }) => ids.has(question)), 'Set "question" to the id of a question of this eval'],
    [wrong(({ answer }) => answer !== undefined && answer !== null), 'Give each label the "answer" a person judged'],
    [wrong(({ pass }) => pass === true || pass === false), 'Set "pass" to true or false, as a person judged it'],
  ].flatMap(([labels, message]) => (labels.length > 0 ? [`${message}; wrong for ${quoted(labels)}.`] : []));
  if (found.length > 0) return found;
  const answers = data.cases.map(({ question, answer }) => JSON.stringify([question, answer], inOrder));
  const repeated = data.cases.filter((_, index) => answers.indexOf(answers[index]) !== index).map(({ id }) => id);
  if (repeated.length > 0) return [`Label each answer once; repeated in ${quoted(repeated)}.`];
  const { failures, passes } = labelCounts(data);
  return failures + passes < MIN_LABELS || Math.min(failures, passes) < MIN_OF_EACH
    ? [
        `Label at least ${MIN_LABELS} answers, with at least ${MIN_OF_EACH} that pass and ${MIN_OF_EACH} that fail; this file has ${passes} that pass and ${failures} that fail.`,
      ]
    : [];
}

const byId = (items) => items.toSorted((a, b) => (a.id < b.id ? -1 : 1));

export function labelsHash({ cases }, questions) {
  const used = new Set(cases.map(({ question }) => question));
  const judged = cases.map(({ id, question, answer, pass }) => ({ id, question, answer, pass }));
  return questionHash([byId(judged), byId(questions.filter(({ id }) => used.has(id)))]);
}

export const agreesEnough = (agreed, labels) =>
  Object.entries(labels).every(([kind, count]) => agreed[kind] / count >= MIN_AGREEMENT);

export function calibrationProblems(record, labels, questions, name) {
  const again = `run evals:${name} --calibrate-judge`;
  if (!isObject(record) || !isText(record.setup) || record.labels !== labelsHash(labels, questions))
    return [`The labels or their questions changed since the judge was calibrated; ${again}.`];
  const counts = labelCounts(labels);
  const isCount = ([kind, count]) => {
    const agreed = record.agreed?.[kind];
    return Number.isInteger(agreed) && agreed >= 0 && agreed <= count;
  };
  if (!Object.entries(counts).every(isCount)) return [`The number of labels the judge agreed with is wrong; ${again}.`];
  if (agreesEnough(record.agreed, counts)) return [];
  const { failures, passes } = record.agreed;
  return [
    `Improve the judge, then ${again}. It agreed with people on ${failures} of ${counts.failures} failures and ${passes} of ${counts.passes} passes; it needs ${MIN_AGREEMENT * 100}% of each.`,
  ];
}

export function sharedQuestions(questions, others) {
  const contentOf = ({ id, ...content }) => JSON.stringify(Object.keys(content).length > 0 ? content : id, inOrder);
  const ids = new Set(others.map(({ id }) => id));
  const known = new Set(others.map(contentOf));
  return questions.filter((item) => ids.has(item.id) || known.has(contentOf(item))).map(({ id }) => id);
}
