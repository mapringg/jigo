import { callHabits } from "./api-calls.ts";
import { constantHabit } from "./api-names.ts";
import { timeHabit } from "./api-times.ts";
import { zodHabits } from "./api-zod.ts";
import { foldersOf } from "./apps.ts";
import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text, variableOf } from "./repairs.ts";

type Context = {
  filename: string;
  cwd: string;
  sourceCode: Source;
  report: (problem: { node: Node; message: string }) => void;
};

const CONTEXT_GET =
  "CallExpression[callee.object.name=/^(c|ctx|context)$/][callee.property.name='get'][callee.computed!=true][arguments.length=1][arguments.0.type='Literal']";
const NAME = /^[A-Za-z_$][\w$]*$/u;

const AROUND =
  /^(?:ChainExpression|ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression|TSTypeAssertion)$/u;

function isCalled(node: Node): boolean {
  const { parent } = node;
  return AROUND.test(parent?.type ?? "") && parent
    ? isCalled(parent)
    : child(parent, "callee") === node || child(parent, "tag") === node;
}

const TAKES_CONTEXT =
  /^(?:(?:create|define)(?:Middleware|Handlers?)|respondWith|onError|notFound|use|except|z?[vV]alidator|upgradeWebSocket)$/u;
const METHOD = /^(?:all|delete|get|on|patch|post|put)$/u;
const APP = /^(?:api|app|router|routes)$/u;
const CONTEXT_TYPE = /(?:(?<!Audio)Context|^Ctx)$/u;
const HANDLER_TYPE = /^(?:Error|Middleware|NotFound)?Handler$/u;
const ONLY_OF_CONTEXT = /^(?:executionCtx|json|redirect|req|var)$/u;

function typeName(type: Node | undefined) {
  const name = child(type, "typeName");
  return text(name, "name") || text(child(name, "right"), "name");
}

function isContextType(type: Node | undefined): boolean {
  if (/^TS(?:Union|Intersection)Type$/u.test(type?.type ?? "")) {
    return list(type, "types").some((each) => isContextType(each));
  }
  const name = typeName(type);
  return name === "Readonly"
    ? isContextType(list(child(type, "typeArguments"), "params")[0])
    : CONTEXT_TYPE.test(name);
}

const typeOf = (node: Node | undefined) =>
  child(node, "typeAnnotation", "typeAnnotation");

function calledName(call: Node | undefined): string {
  const callee = child(call, "callee");
  return callee?.type === "CallExpression"
    ? calledName(callee)
    : text(child(callee, "property"), "name") || text(callee, "name");
}

function isAddress(node: Node) {
  const [start] = list(node, "quasis").map((each) => each.value);
  const raw = Object.entries(start ?? {}).find(([key]) => key === "raw");
  return String(raw?.[1] ?? node.value).startsWith("/");
}

function returnsHandler(run: Node) {
  let around = run.parent;
  if (around?.type === "ReturnStatement") {
    while (around && !/Function/u.test(around.type)) {
      around = around.parent;
    }
  }
  const type = child(around, "returnType", "typeAnnotation");
  return HANDLER_TYPE.test(typeName(type));
}

function takesContext(run: Node) {
  const { parent } = run;
  if (returnsHandler(run)) {
    return true;
  }
  if (parent?.type === "TSSatisfiesExpression") {
    return HANDLER_TYPE.test(typeName(child(parent, "typeAnnotation")));
  }
  if (parent?.type === "VariableDeclarator") {
    return HANDLER_TYPE.test(typeName(typeOf(child(parent, "id"))));
  }
  const name = calledName(parent);
  return (
    TAKES_CONTEXT.test(name) ||
    (METHOD.test(name) &&
      (APP.test(text(child(parent, "callee", "object"), "name")) ||
        list(parent, "arguments").some((each) => isAddress(each))))
  );
}

function isTakenApart(name: Node) {
  const pattern = name.parent?.parent;
  if (
    pattern?.type !== "ObjectPattern" ||
    text(child(name.parent, "key"), "name") !== "c"
  ) {
    return false;
  }
  const type = typeOf(pattern);
  const member = list(type, "members").find(
    (each) => text(child(each, "key"), "name") === "c",
  );
  return member
    ? isContextType(typeOf(member))
    : type?.type === "TSTypeReference";
}

function isContext(source: Source, node: Node | undefined) {
  const variable = node && variableOf(source, node);
  const [def] = variable?.defs ?? [];
  const [name] = variable?.identifiers ?? [];
  if (def?.type === "Variable") {
    return (
      calledName(child(def.node, "init")).replace("tryGet", "get") ===
      "getContext"
    );
  }
  if (def?.type !== "Parameter" || !name) {
    return false;
  }
  const type = typeOf(name);
  if (type) {
    return isContextType(type);
  }
  return (
    isTakenApart(name) ||
    (list(def.node, "params").includes(name) && takesContext(def.node)) ||
    (variable?.references ?? []).some(
      ({ identifier: { parent, range } }) =>
        child(parent, "object")?.range[0] === range[0] &&
        ONLY_OF_CONTEXT.test(text(child(parent, "property"), "name")),
    )
  );
}

const contextHabit = (source: Source, report: Report): Visitor => ({
  [CONTEXT_GET]: (node) => {
    const name = text(list(node, "arguments")[0], "value");
    if (
      name === "" ||
      name in {} ||
      isCalled(node) ||
      !isContext(source, child(node, "callee", "object"))
    ) {
      return;
    }
    const from = text(child(node, "callee", "object"), "name");
    const value = NAME.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
    report(
      node,
      `Write ${from}.var${value}, the one way to read a value of the request.`,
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

const NAME_IN_CONSTRUCTOR =
  "MethodDefinition[kind='constructor'] > FunctionExpression > BlockStatement > ExpressionStatement > AssignmentExpression[operator='='][left.object.type='ThisExpression'][left.property.name='name'][left.computed!=true]";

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
      ...zodHabits(sourceCode, say),
      ...contextHabit(sourceCode, say),
      ...logHabit(sourceCode, say),
      ...errorHabit(sourceCode, say),
      ...(file === OPEN_ADDRESSES ? {} : constantHabit(sourceCode, say, file)),
      ...callHabits(sourceCode, say, file),
      ...timeHabit(sourceCode, say, file),
    };
  },
};
