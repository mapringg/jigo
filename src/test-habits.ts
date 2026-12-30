type Range = [number, number];
type Node = {
  type: string;
  range: Range;
  parent?: Node;
  name?: string;
  value?: unknown;
  shorthand?: boolean;
  typeAnnotation?: Node | null;
  typeName?: Node;
  callee?: Node;
  object?: Node;
  property?: Node;
  expression?: Node;
  left?: Node;
  body?: Node;
  arguments?: Node[];
  params?: Node[];
  elements?: (Node | null)[];
  typeArguments?: Node | null;
  elementTypes?: Node[];
  elementType?: Node;
  optional?: boolean;
};
type Edit = [Range, string];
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
  sourceCode: {
    text: string;
    visitorKeys: Record<string, string[]>;
    getText: (node: Node) => string;
    getScope: (node: Node) => Scope;
  };
  report: (problem: {
    node: Node;
    message: string;
    fix: ((fixer: Fixer) => unknown) | null;
  }) => void;
};
type Table = {
  type: Node | null;
  rows: Node;
  title: Node;
  method: Node;
  run: Node;
  isScreen: boolean;
};
type Column = { key: string; text: string; isUsed: boolean };

const TEST_FILE =
  /\/apps\/[^/]+\/(?<area>src\/(?:routes|tools)|e2e)\/(?:.+\/)?[^/]+\.test\.ts$/u;

const EACH =
  "Use test.for instead of test.each. It passes each row as one value, and what the test needs from its fixtures comes after it.";
const ROWS =
  'Write each row as an object, so a reader sees what each value means: test.for([{ title: "", status: 400 }])("answers $status", async ({ title, status }) => {}). Bun cuts a $ value after 40 characters.';
const COUNT =
  "Use expect.hasAssertions(). Every expect here always runs, so the number proves nothing more.";
const LINES = "Delete the empty lines inside a test.";
const RESPONSE =
  "Call an HTTP response response, and call it answer only after it was read into { status, body }.";

const isFunction = (node?: Node) =>
  node !== undefined && /^(?:Arrow)?Function(?:Expression)?$/u.test(node.type);

function isTestCall({ callee, arguments: given = [] }: Node) {
  const inner = callee?.type === "CallExpression" ? callee.callee : callee;
  const name = inner?.type === "MemberExpression" ? inner.object : inner;
  return (
    name?.name === "test" &&
    /^(?:each|for)?$/u.test(inner?.property?.name ?? "") &&
    isFunction(given.at(-1))
  );
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}

function childrenOf(node: Node, keys: Context["sourceCode"]["visitorKeys"]) {
  const values = new Map<string, unknown>(Object.entries(node));
  return (keys[node.type] ?? [])
    .flatMap((key): unknown => values.get(key))
    .filter((value) => isNode(value));
}

function inside(
  node: Node,
  keys: Context["sourceCode"]["visitorKeys"],
): Node[] {
  return childrenOf(node, keys).flatMap((child) => [
    child,
    ...inside(child, keys),
  ]);
}

const plain = (node: Node): Node =>
  node.type === "TSAsExpression" &&
  node.typeAnnotation?.typeName?.name === "const"
    ? (node.expression ?? node)
    : node;

const listOf = (node: Node | null) =>
  node?.type === "ArrayExpression" &&
  (node.elements ?? []).every(
    (item) => item !== null && item.type !== "SpreadElement",
  )
    ? (node.elements ?? []).filter((item) => item !== null)
    : null;

const NEVER_A_LIST =
  /^(?:Literal|TemplateLiteral|ObjectExpression|ArrowFunctionExpression|UnaryExpression)$/u;

function columnOf(
  item: Node | null,
  body: string,
  { getText }: Context["sourceCode"],
): Column | null {
  if (item === null) {
    return { key: "name", text: "", isUsed: false };
  }
  const name = item.type === "AssignmentPattern" ? item.left : item;
  if (name?.type !== "Identifier" || name.typeAnnotation) {
    return null;
  }
  const text = getText(item);
  const given = getText(name);
  if (!given.startsWith("_")) {
    return { key: given, text, isUsed: true };
  }
  return new RegExp(String.raw`(?<![\w$])${given}(?![\w$])`, "u").test(body)
    ? null
    : { key: given.replace(/^_+/u, "") || "name", text, isUsed: false };
}

const isShort = ({ type, value }: Node) =>
  type === "UnaryExpression" ||
  (type === "Literal" && String(value).length <= 40);

function titleWith(title: string, columns: Column[], lists: Node[][]) {
  const places = title.match(/%[sdi]/gu) ?? [];
  const printsTheSame = places.every((place, at) =>
    lists.every((list) => {
      const value = list[at];
      return value !== undefined && (place !== "%s" || isShort(value));
    }),
  );
  if (
    /\$|%(?![sdi])|%[sdi](?:[\w[]|\.\w)/u.test(title) ||
    places.length > columns.length ||
    !printsTheSame
  ) {
    return null;
  }
  const keys = columns.values();
  return title.replaceAll(/%[sdi]/gu, () => `$${keys.next().value?.key ?? ""}`);
}

function typeOf(type: Node, keys: string[], getText: (node: Node) => string) {
  const [tuple] = type.params ?? [];
  const parts = tuple?.elementTypes ?? [];
  const isPlain = parts.every(
    (part) =>
      part.optional !== true &&
      !/^TS(?:Optional|Rest)Type$/u.test(part.type) &&
      part.elementType?.type !== "TSRestType",
  );
  if (!tuple || !isPlain || parts.length !== keys.length) {
    return null;
  }
  const fields = parts.map(
    (part, index) =>
      `${keys[index] ?? ""}: ${getText(part.elementType ?? part)}`,
  );
  return [tuple.range, `{ ${fields.join("; ")} }`] satisfies Edit;
}

function splitParams({ rows, method, run, isScreen }: Table) {
  const params = run.params ?? [];
  if (method.name === "for") {
    const [row, ...others] = params;
    return row?.type === "ArrayPattern" && !row.typeAnnotation
      ? { items: row.elements ?? [], others }
      : null;
  }
  const widths = (rows.elements ?? []).map(
    (row) => listOf(row)?.length ?? Infinity,
  );
  const width = isScreen ? Math.max(...widths) : params.length;
  return isScreen && Math.min(...widths) !== width
    ? null
    : { items: params.slice(0, width), others: params.slice(width) };
}

function columnsOf(
  { items }: { items: (Node | null)[] },
  body: Node,
  source: Context["sourceCode"],
) {
  const text = source.getText(body);
  const columns = items
    .map((item) => columnOf(item, text, source))
    .filter((column) => column !== null);
  const isClear = new Set(columns.map(({ key }) => key)).size === items.length;
  return isClear ? columns : null;
}

function rowsAsObjects(rows: Node, columns: Column[], isConst: boolean) {
  const all = listOf(rows) ?? [];
  const lists = all.flatMap((row) => {
    const list = listOf(row);
    return list ? [{ row, list }] : [];
  });
  const lengths = new Set(lists.map(({ list }) => list.length));
  const isClear =
    lists.length === all.length &&
    Math.max(...lengths) <= columns.length &&
    (lengths.size === 1 || !isConst);
  return lists.length > 0 && isClear ? lists : null;
}

function toObjects(table: Table, source: Context["sourceCode"]): Edit[] | null {
  const { title, method, run } = table;
  const { getText } = source;
  const rows = plain(table.rows);
  const params = run.params ?? [];
  const split = splitParams({ ...table, rows });
  const [first] = params;
  const last = params.at(-1);
  const columns = split && run.body ? columnsOf(split, run.body, source) : null;
  if (!split || !columns || !first || !last || title.type !== "Literal") {
    return null;
  }
  const names = columns.map(({ key }) => key);
  const lists = rowsAsObjects(rows, columns, rows !== table.rows);
  const type = table.type && typeOf(table.type, names, getText);
  if (!lists || (table.type && !type)) {
    return null;
  }
  const newTitle = titleWith(
    getText(title),
    columns,
    lists.map(({ list }) => list),
  );
  if (newTitle === null) {
    return null;
  }
  const objects = lists.map(({ row, list }): Edit => {
    const values = list.map((value, at) => {
      const key = names[at] ?? "";
      const text = getText(value);
      return key === text ? key : `${key}: ${text}`;
    });
    return [row.range, `{ ${values.join(", ")} }`];
  });
  const used = columns.filter(({ isUsed }) => isUsed).map(({ text }) => text);
  const others = split.others.map((item) => getText(item));
  const pattern = used.length > 0 ? `{ ${used.join(", ")} }` : "_row";
  const isEmpty = used.length === 0 && others.length === 0;
  return [
    ...objects,
    [method.range, "for"],
    ...(type ? [type] : []),
    [title.range, newTitle],
    [
      [first.range[0], last.range[1]],
      isEmpty ? "" : [pattern, ...others].join(", "),
    ],
  ];
}

function toFor(table: Table): Edit[] | null {
  const { method, run, isScreen } = table;
  const rows = plain(table.rows).elements ?? [];
  const params = run.params ?? [];
  const change: Edit = [method.range, "for"];
  const [first] = params;
  if (params.length > (isScreen ? 2 : 1)) {
    return null;
  }
  if (rows.some((row) => NEVER_A_LIST.test(row?.type ?? ""))) {
    return [change];
  }
  if (
    table.type ||
    rows.length === 0 ||
    !rows.every((row) => listOf(row)?.length === 1) ||
    first?.type === "RestElement"
  ) {
    return null;
  }
  return first
    ? [
        change,
        [[first.range[0], first.range[0]], "["],
        [[first.range[1], first.range[1]], "]"],
      ]
    : [change];
}

function hasWideRows({ rows, method, run, isScreen }: Table) {
  const params = run.params ?? [];
  if (method.name === "for") {
    const [row] = params;
    return row?.type === "ArrayPattern" && (row.elements ?? []).length > 1;
  }
  const lists = (plain(rows).elements ?? []).map((row) => listOf(row));
  return lists.length > 0 && lists.every((row) => row !== null)
    ? lists.some((row) => row.length > 1)
    : !isScreen && params.length > 1;
}

function tableOf(call: Node, isScreen: boolean): Table | null {
  const { callee, arguments: given = [] } = call;
  const method = callee?.callee?.property;
  const [rows] = callee?.arguments ?? [];
  const [title] = given;
  const run = given.at(-1);
  const type = callee?.typeArguments ?? null;
  return rows && title && run && method
    ? { type, rows, title, method, run, isScreen }
    : null;
}

const MAY_NOT_RUN =
  /Function|^(?:(?:For|While|DoWhile|If|Try|Switch|ForIn|ForOf)Statement|ConditionalExpression|LogicalExpression|ChainExpression|ReturnStatement)$/u;

const isExpect = ({ type, callee }: Node) =>
  type === "CallExpression" && callee?.name === "expect";

function countProvesNothing(
  { arguments: given = [] }: Node,
  body: Node,
  keys: Context["sourceCode"]["visitorKeys"],
) {
  const nodes = inside(body, keys);
  const mayNotRun = nodes
    .filter(({ type }) => MAY_NOT_RUN.test(type))
    .some(
      (node) =>
        node.type === "ReturnStatement" ||
        inside(node, keys).some((item) => isExpect(item)),
    );
  return (
    !mayNotRun &&
    nodes.filter((node) => isExpect(node)).length === given[0]?.value
  );
}

const contains = (outer: Node, inner: Node) =>
  outer.range[0] <= inner.range[0] && inner.range[1] <= outer.range[1];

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
  const isTaken =
    /\bresponse\b/u.test(text.slice(...block.range)) ||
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
    if (area === undefined) {
      return {};
    }
    const { visitorKeys: keys, text } = sourceCode;
    const unread = new Set<Variable>();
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
      const body = call.arguments?.at(-1)?.body;
      if (!body) {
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
        const { object, property } = node.callee ?? {};
        if (
          object?.name === "expect" &&
          property?.name === "assertions" &&
          countProvesNothing(node, body, keys)
        ) {
          say(node, COUNT, [[node.range, "expect.hasAssertions()"]]);
        }
      }
    }

    return {
      CallExpression(node: Node) {
        if (isTestCall(node)) {
          checkTable(node);
          checkBody(node);
        }
      },
      "CallExpression > MemberExpression.callee[property.name=/^(json|text)$/] > Identifier.object[name=/^(res|result|answer)$/], CallExpression > MemberExpression.callee[property.name=/^(get|getSetCookie)$/] > MemberExpression[property.name='headers'] > Identifier.object[name=/^(res|result|answer)$/]"(
        node: Node,
      ) {
        const found = sourceCode
          .getScope(node)
          .references.find(({ identifier }) => identifier === node)?.resolved;
        if (found) {
          unread.add(found);
        }
      },
      "Program:exit"() {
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
