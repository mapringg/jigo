import { constantHabit } from "./api-names.ts";
import { zodHabits } from "./api-zod.ts";
import { foldersOf } from "./apps.ts";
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

const contextHabit = (report: Report): Visitor => ({
  [CONTEXT_GET]: (node) => {
    const name = text(list(node, "arguments")[0], "value");
    const from = text(child(node, "callee", "object"), "name");
    const isPlain = NAME.test(name) && !child(node, "typeArguments");
    report(
      node,
      `Write ${from}.var.${name}, the one way to read a value of the request.`,
      isPlain ? [[node.range, `${from}.var.${name}`]] : [],
    );
  },
});

const LOG_CALL =
  "CallExpression[callee.object.name='log'][callee.property.name=/^(debug|info|warn|error)$/]";
const FIRST_CAPITAL = /^[A-Z](?=[a-z]*(?![A-Za-z\d_]))/u;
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
  if (better !== old) {
    report(
      node,
      "Start a log text with a small letter, and end it without a full stop or colon. A first word with a second capital letter, such as LINE or MongoDB, stays as it is.",
      [[node.range, `${quote}${better}${quote}`]],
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

function classOf(node: Node | undefined): Node | undefined {
  return node === undefined || node.type.startsWith("Class")
    ? node
    : classOf(node.parent);
}

const errorHabit = (source: Source, report: Report): Visitor => ({
  [NAME_IN_CONSTRUCTOR]: (node) => {
    const body = classOf(node);
    if (!body || !child(body.parent, "superClass")) {
      return;
    }
    const value = child(node, "right");
    const statement = node.parent;
    const isFixed =
      value?.type === "Literal" &&
      statement?.parent?.parent?.parent?.parent === body;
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
      ...zodHabits(sourceCode, say),
      ...contextHabit(say),
      ...logHabit(sourceCode, say),
      ...errorHabit(sourceCode, say),
      ...(rest.join("/") === OPEN_ADDRESSES
        ? {}
        : constantHabit(sourceCode, say)),
    };
  },
};
