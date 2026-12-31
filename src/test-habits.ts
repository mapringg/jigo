import type { Edit, Node, Range, Source } from "./syntax.ts";
import { childrenOf, contains, inside, runOf } from "./syntax.ts";
import { readsDate, readsWhileLoading } from "./test-dates.ts";

type Fixer = { replaceTextRange: (range: Range, text: string) => unknown };
type Variable = {
  name: string;
  scope: Scope;
  identifiers: Node[];
  defs: { type: string; node: Node }[];
  references: { identifier: Node }[];
};
type Scope = {
  block: Node;
  set: Map<string, Variable>;
  upper: Scope | null;
  references: { identifier: Node; resolved: Variable | null }[];
};
type Context = {
  filename: string;
  sourceCode: Source & {
    getScope: (node: Node) => Scope;
    scopeManager: { scopes: Scope[] };
  };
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
const SAME_NAME =
  "Another test in this file has the same name, so also give each one a name of its own.";
const ROWS =
  'Write each row as an object, so a reader sees what each value means: test.for([{ title: "", status: 400 }])("answers $status", async ({ title, status }) => {}). Bun cuts a $ value after 40 characters.';
const ONE =
  'Write each value without the list around it: test.for(["a", "b"])("answers %s", async (tag) => {}). If the test needs the list itself, write each row as an object: { tags: ["a"] }.';
const COUNT =
  "Use expect.hasAssertions(). If the number proves that a check ran, or that one did not, write expect.assertions(n) on the line after it.";
const LINES = "Delete the empty lines inside a test.";
const RESPONSE =
  "Call an HTTP response response, and call it answer only after it was read into { status, body }.";
const LOADING =
  "Write the date out, or read it inside the test or the fixture. This runs while the file loads, before a test sets its clock, so it gives today's date, and the test can fail on another day.";
const MEASURES =
  "If the helper only measures how long something takes, let it use performance.now().";
const NO_CLOCK =
  "Write the date out, and set the clock with clock(at), which the test gets.";

function isTestCall({ callee }: Node) {
  const inner = callee?.callee ?? callee;
  return (
    (inner?.object ?? inner)?.name === "test" &&
    /^(?:each|for)?$/u.test(inner?.property?.name ?? "")
  );
}

type Rows = (Node | null | undefined)[];

const everyRow = (rows: Rows, isRight: (row: Rows[number]) => boolean) =>
  rows.length > 0 && rows.every((row) => isRight(row));

const isPlainValue = (row: Node | null | undefined) =>
  row?.type === "Literal" &&
  /^(?:string|number|boolean)$/u.test(typeof row.value);

const titleOf = ({ arguments: [title] = [] }: Node) =>
  title?.type === "TemplateLiteral" && title.expressions?.length === 0
    ? title.quasis?.[0]?.value?.cooked
    : title?.value;

const PLAIN_TITLE = /^["'][^\\$%]*(?:%[sid][^\\$%]*)?["']$/u;

function passesTheSame({ callee, arguments: given = [] }: Node) {
  const rows = callee?.arguments?.[0]?.elements ?? [];
  const [title, run] = given;
  const [value, ...others] = run?.params ?? [];
  return (
    !callee?.typeArguments &&
    everyRow(rows, isPlainValue) &&
    PLAIN_TITLE.test(title?.raw ?? "") &&
    run?.type === "ArrowFunctionExpression" &&
    value?.type === "Identifier" &&
    !value.typeAnnotation &&
    others.length === 0
  );
}

const bare = (node: Node | null | undefined) => node?.expression ?? node;

const hasRow = (rows: Rows, type: string) =>
  rows.some((row) => row?.type === type);

const mayHoldLists = (rows: Rows, [row, ...others]: Node[]) =>
  hasRow(rows, "ArrayExpression") ||
  (others.length > 0 &&
    row?.type !== "ObjectPattern" &&
    !hasRow(rows, "ObjectExpression"));

const isListOfOne = (row: Node | null | undefined) =>
  row?.elements?.length === 1 && row.elements[0]?.type !== "SpreadElement";

function listTakenApart(
  { params = [], body }: Node,
  keys: Source["visitorKeys"],
) {
  const [row] = params;
  const places = body ? inside(body, keys) : [];
  const named = places.filter(
    ({ init }) => init?.type === "Identifier" && init.name === row?.name,
  );
  return [row, ...named.map(({ id }) => id)].find(
    (node) => node?.type === "ArrayPattern",
  );
}

function adviceForLists(
  call: Node,
  isScreen: boolean,
  keys: Source["visitorKeys"],
) {
  const run = runOf(call);
  const params = run?.params ?? [];
  const isEach = call.callee?.callee?.property?.name === "each";
  const taken = run && listTakenApart(run, keys);
  const given = bare(call.callee?.arguments?.[0])?.elements ?? [];
  const rows = given.map((row) => bare(row));
  if (everyRow(rows, isPlainValue) || (!isEach && !taken)) {
    return null;
  }
  if (
    rows.length > 0 ? rows.every((row) => isListOfOne(row)) : isListOfOne(taken)
  ) {
    return ONE;
  }
  const names = isScreen ? params.slice(0, 1) : params;
  return taken || mayHoldLists(rows, names) ? ROWS : null;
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

const METHOD = /^(?:get|post|put|patch|delete|head|request|fetch|goto)$/u;
const ASKED = /^(?:request|client|api|app|page|route)$/u;
const ADDRESS = /^["'`](?:\/|https?:)/u;

const AROUND =
  /^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression)$/u;

const within = (node: Node | null | undefined): Node | null | undefined =>
  AROUND.test(node?.type ?? "") ? within(node?.expression) : node;

function makesResponse(init: Node | null | undefined) {
  const { type, argument, callee } = init ?? {};
  const awaited = type === "AwaitExpression" ? argument?.callee : undefined;
  return (
    (type === "NewExpression" && callee?.name === "Response") ||
    (type === "CallExpression" && callee?.object?.name === "Response") ||
    awaited?.name === "fetch" ||
    CLIENT.test(awaited?.property?.name ?? "")
  );
}

function asksServer(call: Node | null | undefined, { getText }: Source) {
  const { callee, arguments: [address] = [] } = call ?? {};
  const { object, property } = callee ?? {};
  return (
    callee?.name === "fetch" ||
    CLIENT.test(property?.name ?? "") ||
    (METHOD.test(property?.name ?? "") &&
      (ASKED.test((object?.property ?? object)?.name ?? "") ||
        (address !== undefined && ADDRESS.test(getText(address)))))
  );
}

const ALSO_OF_FILES = /^(?:text|bytes|arrayBuffer)$/u;
const ONLY_OF_RESPONSES =
  /^(?:blob|body|headers|ok|redirected|status|statusText|url)$/u;

const isSame = (a: Node | null | undefined, b: Node) =>
  a?.range[0] === b.range[0] && a.range[1] === b.range[1];

function provesResponse(use: Node, source: Source) {
  const { parent } = use;
  if (parent?.type === "MemberExpression") {
    return (
      isSame(parent.object, use) &&
      ONLY_OF_RESPONSES.test(parent.property?.name ?? "")
    );
  }
  if (parent?.type === "AssignmentExpression") {
    const right = within(parent.right);
    return (
      isSame(parent.left, use) &&
      (makesResponse(right) || asksServer(right?.argument, source))
    );
  }
  return (
    parent?.type === "VariableDeclarator" &&
    isSame(parent.init, use) &&
    (parent.id?.properties ?? []).some(({ key }) =>
      ONLY_OF_RESPONSES.test(key?.name ?? ""),
    )
  );
}

function isSurelyResponse(
  { identifiers: [name], defs: [def], references }: Variable,
  source: Source,
) {
  const init = within(name?.parent?.init);
  const { parent: call } = def?.type === "Parameter" ? def.node : {};
  const isThen = call?.callee?.property?.name === "then";
  return (
    asksServer(isThen ? call.callee?.object : init?.argument, source) ||
    references.some(({ identifier }) => provesResponse(identifier, source))
  );
}

function mayBeResponse(variable: Variable, read: string, source: Source) {
  const [name] = variable.identifiers;
  const init = within(name?.parent?.init);
  const outer = name?.parent?.type === "Property" ? name.parent.parent : null;
  const type = name?.typeAnnotation ?? outer?.typeAnnotation;
  if (makesResponse(init)) {
    return true;
  }
  if (type) {
    return (
      /Response\b/u.test(source.getText(type)) ||
      isSurelyResponse(variable, source)
    );
  }
  if (ALSO_OF_FILES.test(read)) {
    return isSurelyResponse(variable, source);
  }
  return (
    !init ||
    read === "json" ||
    (init.type === "AwaitExpression" &&
      !/^(?:blob|formData)$/u.test(init.argument?.callee?.property?.name ?? ""))
  );
}

const isOwnName = ({ defs: [def] }: Variable) =>
  /^(?:Parameter|Variable)$/u.test(def?.type ?? "") &&
  def?.node.parent?.callee?.name !== "Promise";

const isNamedAbove = (scope: Scope | null, name: string): boolean =>
  scope !== null && (scope.set.has(name) || isNamedAbove(scope.upper, name));

function rename(
  variable: Variable,
  all: Variable[],
  { text }: { text: string },
) {
  const { name, scope, identifiers, references } = variable;
  const { block } = scope;
  const declared = identifiers[0]?.parent;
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
    declared?.parent?.kind !== "const" ||
    !makesResponse(declared.init) ||
    named?.length !== places.size ||
    /\bresponse\b|\\u/u.test(code) ||
    isNamedAbove(scope.upper, "response") ||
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
    const tables: { call: Node; method: Node }[] = [];
    const titles: unknown[] = [];
    const dates: Node[] = [];
    const isOfApi = /\/apps\/[^/]+\/src\//u.test(filename);
    const uses = { isClock: false };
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
      const method = call.callee?.callee?.property;
      if (!method) {
        return;
      }
      const advice = adviceForLists(call, area === "e2e", keys);
      if (advice !== null) {
        say(method, advice, null);
      } else if (method.name === "each") {
        tables.push({ call, method });
      }
    }

    function checkBody(call: Node) {
      const run = runOf(call);
      const body = run?.body;
      if (!run || !body) {
        return;
      }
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
          say(node, COUNT, null);
        }
      }
    }

    function reportTables() {
      for (const { call, method } of tables) {
        const title = titleOf(call);
        const isTwice = titles.filter((each) => each === title).length > 1;
        if (typeof title === "string" && isTwice) {
          say(method, `${EACH} ${SAME_NAME}`, null);
        } else {
          say(
            method,
            EACH,
            passesTheSame(call) ? [[method.range, "for"]] : null,
          );
        }
      }
    }

    function reportDates(program: Node) {
      const loading = readsWhileLoading({ path: filename, program, keys });
      for (const node of loading) {
        say(node, readsDate(node) ? LOADING : `${LOADING} ${MEASURES}`, null);
      }
      if (area !== undefined && !uses.isClock) {
        for (const node of dates.filter((each) => !loading.has(each))) {
          say(node, NO_CLOCK, null);
        }
      }
    }

    function reportResponses() {
      for (const { set } of sourceCode.scopeManager.scopes) {
        const found = set.get("res");
        if (found && isOwnName(found)) {
          unread.add(found);
        }
      }
      for (const variable of unread) {
        const [node] = variable.identifiers;
        if (node) {
          say(node, RESPONSE, rename(variable, [...unread], sourceCode));
        }
      }
    }

    return {
      CallExpression(node: Node) {
        if (area !== undefined && isTestCall(node)) {
          titles.push(titleOf(node));
          checkTable(node);
          checkBody(node);
        }
      },
      ":matches(NewExpression, CallExpression)"(node: Node) {
        const { object, property } = node.callee ?? {};
        if (
          readsDate(node) ||
          (object?.name === "performance" && property?.name === "now")
        ) {
          dates.push(node);
        }
      },
      "Identifier[name='clock']"() {
        uses.isClock = true;
      },
      "CallExpression > MemberExpression.callee[property.name=/^(json|text|blob|bytes|arrayBuffer|formData)$/] > Identifier.object[name=/^(result|answer)$/], CallExpression > MemberExpression.callee[property.name=/^(get|getSetCookie)$/] > MemberExpression[property.name='headers'] > Identifier.object[name=/^(result|answer)$/]"(
        node: Node,
      ) {
        const found = sourceCode
          .getScope(node)
          .references.find(({ identifier }) => identifier === node)?.resolved;
        const read = node.parent?.property?.name ?? "";
        if (found && mayBeResponse(found, read, sourceCode)) {
          unread.add(found);
        }
      },
      "Program:exit"(program: Node) {
        reportTables();
        reportResponses();
        if (isOfApi) {
          reportDates(program);
        }
      },
    };
  },
};
