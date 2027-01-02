import { foldersOf } from "../helpers/apps.ts";
import type { Node, Report, Source, Visitor } from "../helpers/repairs.ts";
import { child, list, text } from "../helpers/repairs.ts";
import { callHabits } from "./calls.ts";
import { constantHabit } from "./names.ts";
import { zodHabits } from "./zod.ts";

type Context = {
  filename: string;
  cwd: string;
  sourceCode: Source;
  report: (problem: { node: Node; message: string }) => void;
};

const NAME = /^[A-Za-z_$][\w$]*$/u;
const CONTEXT_GET =
  "CallExpression[callee.object.name='c'][callee.property.name='get'][callee.computed!=true][arguments.length=1]:not(CallExpression > .callee):not(:function:has(> Identifier.params[name='c'][typeAnnotation.typeAnnotation.typeName.name=/^(FormData|Headers|Map|URLSearchParams)$/]) *):not(Program:has(VariableDeclarator[id.name='c'] > NewExpression[callee.name=/^(FormData|Headers|Map|URLSearchParams)$/]) *) > Literal[value=/^./]";

const contextHabit = (report: Report): Visitor => ({
  [CONTEXT_GET]: (node) => {
    const name = text(node, "value");
    const value = NAME.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
    report(
      node.parent ?? node,
      `Write c.var${value}, the one way to read a value of the request.`,
    );
  },
});

const LOG_CALL =
  "CallExpression[callee.object.name='log'][callee.property.name=/^(debug|info|warn|error)$/][callee.computed!=true]";
const FIRST_CAPITAL =
  /^(?!(?:Central|Facebook|Google|I|Instagram|Mandrill|Postgres|Redis|Slack|Stripe)\b)[A-Z](?=[a-z]*(?:['’-][a-z]+)*[.,:;!?]*(?:\s|$))/u;
const LAST_SIGN = /[.:]$/u;

function checkLogText(source: Source, report: Report, node: Node | undefined) {
  if (node?.type === "ConditionalExpression") {
    checkLogText(source, report, child(node, "consequent"));
    checkLogText(source, report, child(node, "alternate"));
    return;
  }
  if (
    node?.type === "BinaryExpression" ||
    list(node, "expressions").length > 0
  ) {
    report(
      node ?? { type: "", range: [0, 0] },
      'Write a fixed text, and put what changes in the fields: log.warn("read failed", { name }). A search then finds every line of one kind.',
    );
    return;
  }
  if (
    node?.type !== "TemplateLiteral" &&
    (node?.type !== "Literal" || typeof node.value !== "string")
  ) {
    return;
  }
  const words = source.getText(node).slice(1, -1);
  if (FIRST_CAPITAL.test(words) || LAST_SIGN.test(words)) {
    report(
      node,
      'Start a log text with a small letter, and end it without a full stop or colon. A name keeps its capital: this rule knows a second capital letter, such as LINE or MongoDB, and a few names, such as Redis. Put a word in front of any other name, such as "the Acme call failed".',
    );
  }
}

const logHabit = (source: Source, report: Report): Visitor => ({
  [LOG_CALL]: (node) => {
    checkLogText(source, report, list(node, "arguments")[0]);
  },
});

const OPEN_ADDRESSES = "middleware/public-routes.ts";

export const api = {
  meta: { type: "problem", schema: [] },
  create({ filename, cwd, sourceCode, report }: Context): Visitor {
    const [top, app = "", folder, ...rest] = filename
      .slice(cwd.length + 1)
      .split("/");
    if (top !== "apps" || folder !== "src") {
      return {};
    }
    const say: Report = (node, message) => {
      report({ node, message });
    };
    if (!foldersOf("api").includes(app)) {
      return logHabit(sourceCode, say);
    }
    const file = rest.join("/");
    return {
      ...zodHabits(say),
      ...contextHabit(say),
      ...logHabit(sourceCode, say),
      ...(file === OPEN_ADDRESSES ? {} : constantHabit(sourceCode, say, file)),
      ...callHabits(sourceCode, say, file),
    };
  },
};
