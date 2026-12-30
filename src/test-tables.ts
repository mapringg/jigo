import type { Edit, Node, Source } from "./syntax.ts";
import { runOf } from "./syntax.ts";

type Table = {
  type: Node | null;
  rows: Node;
  title: Node;
  method: Node;
  run: Node;
  isScreen: boolean;
};
type Column = { key: string; text: string; isUsed: boolean };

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
  { getText }: Source,
): Column | null {
  if (item === null) {
    return { key: "name", text: "", isUsed: false };
  }
  if (item.type !== "Identifier" || item.typeAnnotation) {
    return null;
  }
  const text = getText(item);
  if (!text.startsWith("_")) {
    return { key: text, text, isUsed: true };
  }
  return new RegExp(String.raw`(?<![\w$])${text}(?![\w$])`, "u").test(body)
    ? null
    : { key: text.replace(/^_+/u, "") || "name", text, isUsed: false };
}

const isWhole = ({ type, value }: Node) =>
  type === "Literal" && Number.isSafeInteger(value);

function printsTheSame(value: Node | undefined, place: string) {
  const number =
    value?.type === "UnaryExpression" && value.operator === "-"
      ? value.argument
      : value;
  if (!value || !number) {
    return false;
  }
  if (isWhole(number)) {
    return number === value || number.value !== 0;
  }
  return (
    place === "%s" &&
    value.type === "Literal" &&
    (value.raw === "null" ||
      typeof value.value === "boolean" ||
      (typeof value.value === "string" && value.value.length <= 40))
  );
}

const RUNS_ON = /%[sdi](?![ ,:!?)'"/-])/u;

function titleWith(title: string, columns: Column[], lists: Node[][]) {
  const places = title.match(/%[sdi]/gu) ?? [];
  if (
    /\$|%(?![sdi])/u.test(title) ||
    RUNS_ON.test(title) ||
    places.length > columns.length ||
    !places.every((place, at) =>
      lists.every((list) => printsTheSame(list[at], place)),
    )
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
  { items, others }: { items: (Node | null)[]; others: Node[] },
  body: Node,
  source: Source,
) {
  const text = [...others, body].map((node) => source.getText(node)).join("\n");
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

export function toObjects(table: Table, source: Source): Edit[] | null {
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

export function toFor(table: Table): Edit[] | null {
  const { method, run, isScreen } = table;
  const rows = plain(table.rows).elements ?? [];
  const params = run.params ?? [];
  const change: Edit = [method.range, "for"];
  const [first] = params;
  if (
    params.length > (isScreen ? 2 : 1) ||
    /^(?:RestElement|AssignmentPattern)$/u.test(first?.type ?? "")
  ) {
    return null;
  }
  if (
    rows.length > 0 &&
    rows.every((row) => NEVER_A_LIST.test(row?.type ?? ""))
  ) {
    return [change];
  }
  if (
    table.type ||
    rows.length === 0 ||
    !rows.every((row) => listOf(row)?.length === 1)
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

export function hasWideRows({ rows, method, run, isScreen }: Table) {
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

export function tableOf(call: Node, isScreen: boolean): Table | null {
  const { callee, arguments: given = [] } = call;
  const method = callee?.callee?.property;
  const [rows] = callee?.arguments ?? [];
  const [title] = given;
  const run = runOf(call);
  const type = callee?.typeArguments ?? null;
  return rows && title && run && method
    ? { type, rows, title, method, run, isScreen }
    : null;
}
