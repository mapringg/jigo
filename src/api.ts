import path from "node:path";

import { constantHabit } from "./api-names.ts";
import { zodHabits } from "./api-zod.ts";
import { foldersOf } from "./apps.ts";
import { importOf, variableOf } from "./certain.ts";
import { plan } from "./plan.ts";
import { resolved, textOf } from "./project-files.ts";
import type { Fix, Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";

type Context = {
  filename: string;
  cwd: string;
  sourceCode: Source;
  report: (problem: { node: Node; message: string; fix: Fix }) => void;
};

const CONTEXT_GET =
  "CallExpression[callee.object.name=/^(c|ctx|context)$/][callee.property.name='get'][arguments.length=1][arguments.0.type='Literal']";
const NAME = /^[A-Za-z_$][\w$]*$/u;

const GIVES_CONTEXT =
  /^(?:createMiddleware|defineHandler|defineMiddleware|notFound|onError|respondWith|use)$/u;

function givesContext(node: Node | undefined): boolean {
  const callee = child(node, "callee");
  return callee?.type === "CallExpression"
    ? givesContext(callee)
    : GIVES_CONTEXT.test(
        text(callee, "name") || text(child(callee, "property"), "name"),
      );
}

function isRequest(source: Source, file: string, node: Node | undefined) {
  const variable = variableOf(source, node);
  const [made] = variable?.defs ?? [];
  const [first] = list(made?.node, "params");
  if (made?.type !== "Parameter" || text(first, "name") !== variable?.name) {
    return false;
  }
  const type = child(first, "typeAnnotation", "typeAnnotation", "typeName");
  if (!type) {
    return givesContext(made.node.parent);
  }
  const { from = "", name = "" } = importOf(variableOf(source, type)) ?? {};
  const words = textOf(resolved(from, path.dirname(file)) ?? "");
  return (
    (from === "hono" && name === "Context") ||
    (new RegExp(String.raw`\btype ${name} = Context<`, "u").test(words) &&
      /import type \{[^}]*\bContext\b[^}]*\} from "hono"/u.test(words))
  );
}

const contextHabit = (
  source: Source,
  report: Report,
  file: string,
): Visitor => ({
  [CONTEXT_GET]: (node) => {
    const name = text(list(node, "arguments")[0], "value");
    const from = text(child(node, "callee", "object"), "name");
    const isPlain =
      NAME.test(name) &&
      !child(node, "typeArguments") &&
      isRequest(source, file, child(node, "callee", "object"));
    const value = NAME.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
    report(
      node,
      `Write ${from}.var${value}, the one way to read a value of the request.`,
      isPlain ? [[node.range, `${from}.var.${name}`]] : [],
    );
  },
});

const LOG_CALL =
  "CallExpression[callee.object.name='log'][callee.property.name=/^(debug|info|warn|error)$/]";
const FIRST_CAPITAL =
  /^(?!(?:Central|Facebook|Google|I|Instagram|Mandrill|Postgres|Redis|Slack|Stripe)\b)[A-Z](?=[a-z]*(?:['’-][a-z]+)*[.,:;!?]*(?:\s|$))/u;
const NAME_OF_MORE_WORDS = /^(?!(?:A|An|The)\s)\S+\s+[A-Z]/u;
const LAST_SIGN = /[.:]+$/u;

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
  if (node?.type !== "Literal" && node?.type !== "TemplateLiteral") {
    return;
  }
  const words = source.getText(node);
  const quote = words.charAt(0);
  const old = words.slice(1, -1);
  const better = old
    .replace(FIRST_CAPITAL, (letter) => letter.toLowerCase())
    .replace(LAST_SIGN, "");
  const mayBeName = FIRST_CAPITAL.test(old) && NAME_OF_MORE_WORDS.test(old);
  if (better !== old) {
    report(
      node,
      'Start a log text with a small letter, and end it without a full stop or colon. A name keeps its capital: this rule knows a second capital letter, such as LINE or MongoDB, and a few names, such as Redis. Put a word in front of any other name, such as "the Acme call failed".',
      plan.logTexts.includes(old) && !mayBeName
        ? [[node.range, `${quote}${better}${quote}`]]
        : [],
    );
  }
}

const logHabit = (source: Source, report: Report): Visitor => ({
  [LOG_CALL]: (node) => {
    checkLogText(source, report, list(node, "arguments")[0]);
  },
});

const NAME_IN_CONSTRUCTOR =
  "MethodDefinition[kind='constructor'] AssignmentExpression[left.object.type='ThisExpression'][left.property.name='name']";

const ERROR_CLASS = /(?:Error|Exception)$/u;

function classOf(node: Node | undefined): Node | undefined {
  return node === undefined || node.type.startsWith("Class")
    ? node
    : classOf(node.parent);
}

const errorHabit = (source: Source, report: Report): Visitor => ({
  [NAME_IN_CONSTRUCTOR]: (node) => {
    const body = classOf(node);
    const names = ["id", "superClass"].map((key) =>
      text(child(body?.parent, key), "name"),
    );
    if (!body || !names.some((name) => ERROR_CLASS.test(name))) {
      return;
    }
    const value = child(node, "right");
    const statement = node.parent;
    const isFixed =
      value?.type === "Literal" &&
      statement?.parent?.parent?.parent?.parent === body &&
      ERROR_CLASS.test(names[1] ?? "") &&
      !/\breturn\b/u.test(source.text.slice(body.range[0], node.range[0])) &&
      [...source.getText(body).matchAll(/\bname\b/gu)].length === 1;
    const start = body.range[0] + 1;
    report(
      node,
      'Write public override name = "X"; as the first line of the class.',
      isFixed
        ? [
            [
              [start, start],
              `\n  public override name = ${source.getText(value)};\n`,
            ],
            [statement.range, ""],
          ]
        : [],
    );
  },
});

const OPEN_ADDRESSES = "middleware/public-routes.ts";

export const api = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, cwd, sourceCode, report }: Context): Visitor {
    const [top, app = "", folder, ...rest] = filename
      .slice(cwd.length + 1)
      .split("/");
    if (top !== "apps" || folder !== "src" || !foldersOf("api").includes(app)) {
      return {};
    }
    const say: Report = (node, message, edits = []) => {
      report({
        node,
        message,
        fix:
          edits.length === 0
            ? null
            : (fixer) => edits.map((edit) => fixer.replaceTextRange(...edit)),
      });
    };
    return {
      ...zodHabits({ source: sourceCode, file: filename }, say),
      ...contextHabit(sourceCode, say, filename),
      ...logHabit(sourceCode, say),
      ...errorHabit(sourceCode, say),
      ...(rest.join("/") === OPEN_ADDRESSES
        ? {}
        : constantHabit(sourceCode, say, filename)),
    };
  },
};
