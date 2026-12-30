import type { Edit, Node, Range, Source } from "./syntax.ts";
import { childrenOf, contains, inside, runOf } from "./syntax.ts";
import { hasWideRows, tableOf, toFor, toObjects } from "./test-tables.ts";

type Fixer = { replaceTextRange: (range: Range, text: string) => unknown };
type Variable = {
  name: string;
  scope: { block: Node };
  identifiers: Node[];
  references: { identifier: Node }[];
};
type Scope = {
  references: { identifier: Node; resolved: Variable | null }[];
};
type Context = {
  filename: string;
  sourceCode: Source & { getScope: (node: Node) => Scope };
  report: (problem: {
    node: Node;
    message: string;
    fix: ((fixer: Fixer) => unknown) | null;
  }) => void;
};
const TEST_FILE =
  /\/apps\/[^/]+\/(?<area>src\/(?:routes|tools)|e2e)\/(?:.+\/)?[^/]+\.test\.ts$/u;

const HELPER_FILE =
  /\/apps\/[^/]+\/(?:src\/lib|e2e)\/(?:.+\/)?[^/]+\.fixture\.ts$/u;

const EACH =
  "Use test.for instead of test.each. It passes each row as one value, and what the test needs from its fixtures comes after it.";
const ROWS =
  'Write each row as an object, so a reader sees what each value means: test.for([{ title: "", status: 400 }])("answers $status", async ({ title, status }) => {}). Bun cuts a $ value after 40 characters.';
const COUNT =
  "Use expect.hasAssertions(). If the number proves that a check ran, or that one did not, write expect.assertions(n) on the line after it.";
const LINES = "Delete the empty lines inside a test.";
const RESPONSE =
  "Call an HTTP response response, and call it answer only after it was read into { status, body }.";

function isTestCall(call: Node) {
  const { callee } = call;
  const inner = callee?.type === "CallExpression" ? callee.callee : callee;
  const name = inner?.type === "MemberExpression" ? inner.object : inner;
  return (
    name?.name === "test" &&
    /^(?:each|for)?$/u.test(inner?.property?.name ?? "") &&
    runOf(call) !== undefined
  );
}

const MAY_NOT_RUN =
  /Function|Class|^(?:(?:For|While|DoWhile|If|Try|Switch|ForIn|ForOf)Statement|LabeledStatement|AssignmentPattern|ConditionalExpression|LogicalExpression|ChainExpression|ReturnStatement)$/u;

const COUNTS_NOTHING =
  /^(?:assertions|hasAssertions|not|any|anything|closeTo|(?:array|object|string)Containing|stringMatching)$/u;

const HOLDS_NO_CHECK =
  /^(?:vitest|hono\/testing|node:.+|@mapringg\/jigo\/fake|#\/(?:app|schemas\/.+|lib\/(?:error-codes|errors|json))\.ts)$/u;

function mayHideChecks(
  program: Node,
  tests: Node[],
  keys: Source["visitorKeys"],
) {
  return inside(program, keys).some(({ type, name, source, parent, range }) => {
    if (/^Import(?:Declaration|Expression)$/u.test(type)) {
      const from = source?.value;
      return typeof from !== "string" || !HOLDS_NO_CHECK.test(from);
    }
    return (
      name === "expect" &&
      parent?.type !== "ImportSpecifier" &&
      !tests.some((test) => contains(test, { type, range }))
    );
  });
}

function countProvesNothing(
  { arguments: given = [] }: Node,
  run: Node,
  keys: Source["visitorKeys"],
) {
  const nodes = run.body ? inside(run.body, keys) : [];
  const unsure = nodes.filter(
    ({ type, operator = "" }) =>
      MAY_NOT_RUN.test(type) || /^(?:&&|\|\||\?\?)=$/u.test(operator),
  );
  const all = inside(run, keys).filter(({ name }) => name === "expect");
  const checks = all.filter(
    ({ parent }) =>
      parent?.type !== "MemberExpression" ||
      !COUNTS_NOTHING.test(parent.property?.name ?? ""),
  );
  return (
    checks.length > 0 &&
    checks.length === given[0]?.value &&
    unsure.every(({ type }) => type !== "ReturnStatement") &&
    checks.every(
      (check) =>
        check.parent?.callee === check &&
        !unsure.some((node) => contains(node, check)),
    )
  );
}

const isExpectCall = ({ callee }: Node, name: string) =>
  callee?.object?.name === "expect" && callee.property?.name === name;

function isAfterHasAssertions(
  node: Node,
  { body }: Node,
  keys: Source["visitorKeys"],
) {
  const statements = body ? childrenOf(body, keys) : [];
  const at = statements.findIndex(({ expression }) => expression === node);
  return isExpectCall(statements[at - 1]?.expression ?? node, "hasAssertions");
}

const CLIENT = /^\$(?:get|post|put|patch|delete|head|options)$/u;

function isResponse({ identifiers }: Variable) {
  const declared = identifiers[0]?.parent;
  const { init } = declared ?? {};
  const made = init?.type === "AwaitExpression" ? init.argument : init;
  if (
    declared?.type !== "VariableDeclarator" ||
    declared.parent?.kind !== "const"
  ) {
    return false;
  }
  return made === init
    ? made?.type === "NewExpression" && made.callee?.name === "Response"
    : made?.type === "CallExpression" &&
        (made.callee?.name === "fetch" ||
          CLIENT.test(made.callee?.property?.name ?? ""));
}

function mayBeResponse(variable: Variable) {
  const init = variable.identifiers[0]?.parent?.init;
  const from = init?.argument?.callee?.property?.name;
  return (
    !init ||
    isResponse(variable) ||
    (init.type === "AwaitExpression" &&
      !/^(?:blob|formData)$/u.test(from ?? ""))
  );
}

function rename(
  variable: Variable,
  all: Variable[],
  { text }: { text: string },
) {
  const { name, scope, identifiers, references } = variable;
  const { block } = scope;
  const places = new Map(
    [...identifiers, ...references.map(({ identifier }) => identifier)].map(
      (node) => [node.range[0], node],
    ),
  );
  const code = text.slice(...block.range);
  const named = code.match(
    new RegExp(String.raw`(?<![\w$])${name}(?![\w$])`, "gu"),
  );
  const isTaken =
    block.type === "Program" ||
    !isResponse(variable) ||
    named?.length !== places.size ||
    /\bresponse\b/u.test(code) ||
    all.some(
      (other) =>
        other.name !== name &&
        (contains(block, other.scope.block) ||
          contains(other.scope.block, block)),
    ) ||
    [...places.values()].some(({ parent }) => parent?.shorthand === true);
  return isTaken
    ? null
    : [...places.keys()].map((start): Edit => [
        [start, start + name.length],
        "response",
      ]);
}

export const testHabits = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, sourceCode, report }: Context) {
    const area = TEST_FILE.exec(filename)?.groups?.area;
    if (area === undefined && !HELPER_FILE.test(filename)) {
      return {};
    }
    const { visitorKeys: keys, text } = sourceCode;
    const unread = new Set<Variable>();
    const tests: Node[] = [];
    const counts: { node: Node; run: Node }[] = [];
    const say = (node: Node, message: string, edits: Edit[] | null) => {
      report({
        node,
        message,
        fix:
          edits &&
          ((fixer) =>
            edits.map(([range, into]) => fixer.replaceTextRange(range, into))),
      });
    };

    function checkTable(call: Node) {
      const table = tableOf(call, area === "e2e");
      if (!table) {
        return;
      }
      if (hasWideRows(table)) {
        say(table.method, ROWS, toObjects(table, sourceCode));
      } else if (table.method.name === "each") {
        say(table.method, EACH, toFor(table));
      }
    }

    function checkBody(call: Node) {
      const run = runOf(call);
      const body = run?.body;
      if (!run || !body) {
        return;
      }
      tests.push(run);
      const nodes = inside(body, keys);
      const texts = nodes.filter(({ type }) => type === "TemplateElement");
      const [from, to] = body.range;
      for (const { 0: gap, index } of text
        .slice(from, to)
        .matchAll(/\n(?:[^\S\n]*\n)+/gu)) {
        const range: Range = [from + index, from + index + gap.length];
        const node = { type: "Gap", range };
        if (!texts.some((item) => contains(item, node))) {
          say(call, LINES, [[range, "\n"]]);
        }
      }
      for (const node of nodes) {
        if (
          isExpectCall(node, "assertions") &&
          node.arguments?.[0]?.value !== 0 &&
          !isAfterHasAssertions(node, run, keys)
        ) {
          counts.push({ node, run });
        }
      }
    }

    return {
      CallExpression(node: Node) {
        if (area !== undefined && isTestCall(node)) {
          checkTable(node);
          checkBody(node);
        }
      },
      "CallExpression > MemberExpression.callee[property.name=/^(json|text|blob|bytes|arrayBuffer|formData)$/] > Identifier.object[name=/^(res|result|answer)$/], CallExpression > MemberExpression.callee[property.name=/^(get|getSetCookie)$/] > MemberExpression[property.name='headers'] > Identifier.object[name=/^(res|result|answer)$/]"(
        node: Node,
      ) {
        const found = sourceCode
          .getScope(node)
          .references.find(({ identifier }) => identifier === node)?.resolved;
        if (
          found &&
          (node.parent?.property?.name === "json" || mayBeResponse(found))
        ) {
          unread.add(found);
        }
      },
      "Program:exit"(program: Node) {
        const isHidden =
          counts.length > 0 && mayHideChecks(program, tests, keys);
        for (const { node, run } of counts) {
          const isSure = !isHidden && countProvesNothing(node, run, keys);
          say(
            node,
            COUNT,
            isSure ? [[node.range, "expect.hasAssertions()"]] : null,
          );
        }
        for (const variable of unread) {
          const [node] = variable.identifiers;
          if (node) {
            say(node, RESPONSE, rename(variable, [...unread], sourceCode));
          }
        }
      },
    };
  },
};
