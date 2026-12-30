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

function isHandler(node: Node) {
  let callee = child(node.parent, "callee");
  while (callee?.type === "CallExpression") {
    callee = child(callee, "callee");
  }
  return (
    list(node.parent, "arguments").includes(node) &&
    /^(?:\w+F|f)actory$/u.test(text(child(callee, "object"), "name")) &&
    /^define(?:Handler|Middleware)$/u.test(
      text(child(callee, "property"), "name"),
    )
  );
}

function isRequest(source: Source, node: Node | undefined) {
  let place = node?.parent;
  while (place) {
    const found = place.type.includes("Function")
      ? source
          .getDeclaredVariables(place)
          .find(({ references }) =>
            references.some(
              ({ identifier }) => identifier.range[0] === node?.range[0],
            ),
          )
      : undefined;
    if (found) {
      return (
        isHandler(place) &&
        text(list(place, "params")[0], "name") === found.name &&
        found.references.every(
          ({ identifier }) => identifier.parent?.type === "MemberExpression",
        )
      );
    }
    place = place.parent;
  }
  return false;
}

const contextHabit = (source: Source, report: Report): Visitor => ({
  [CONTEXT_GET]: (node) => {
    const name = text(list(node, "arguments")[0], "value");
    if (name === "") {
      return;
    }
    const from = text(child(node, "callee", "object"), "name");
    const isPlain =
      NAME.test(name) &&
      !(name in {}) &&
      !child(node, "typeArguments") &&
      child(node.parent, "callee") !== node &&
      child(node.parent, "tag") !== node &&
      isRequest(source, child(node, "callee", "object"));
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
  if (node?.type !== "Literal" && node?.type !== "TemplateLiteral") {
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

const NAME_IN_CONSTRUCTOR =
  "MethodDefinition[kind='constructor'] > FunctionExpression > BlockStatement > ExpressionStatement > AssignmentExpression[operator='='][left.object.type='ThisExpression'][left.property.name='name']";

const ERROR_CLASS = /(?:Error|Exception)$/u;

function classOf(node: Node | undefined): Node | undefined {
  return node === undefined || node.type.startsWith("Class")
    ? node
    : classOf(node.parent);
}

const errorHabit = (source: Source, report: Report): Visitor => ({
  [NAME_IN_CONSTRUCTOR]: (node) => {
    const parent = child(classOf(node)?.parent, "superClass");
    const isText = text(child(node, "right"), "value") !== "";
    if (isText && parent && ERROR_CLASS.test(source.getText(parent))) {
      report(
        node,
        'Write public override name = "X"; as the first line of the class.',
      );
    }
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
      ...contextHabit(sourceCode, say),
      ...logHabit(sourceCode, say),
      ...errorHabit(sourceCode, say),
      ...(rest.join("/") === OPEN_ADDRESSES
        ? {}
        : constantHabit(sourceCode, say)),
    };
  },
};
