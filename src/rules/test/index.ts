import type { Edit, Node, Range, Source } from "../helpers/syntax.ts";
import { contains, inside, runOf } from "../helpers/syntax.ts";
import { readsDate, readsWhileLoading } from "./dates.ts";

type Fixer = { replaceTextRange: (range: Range, text: string) => unknown };
type Context = {
  filename: string;
  sourceCode: Source;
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
const LINES = "Delete the empty lines inside a test.";
const LOADING =
  "Write the date out, or read it inside the test or the fixture. This runs while the file loads, before a test sets its clock, so it gives today's date, and the test can fail on another day.";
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

export const testHabits = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, sourceCode, report }: Context) {
    const area = TEST_FILE.exec(filename)?.groups?.area;
    if (area === undefined && !HELPER_FILE.test(filename)) {
      return {};
    }
    const { visitorKeys: keys, text } = sourceCode;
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
        say(node, LOADING, null);
      }
      if (area !== undefined && !uses.isClock) {
        for (const node of dates.filter((each) => !loading.has(each))) {
          say(node, NO_CLOCK, null);
        }
      }
    }

    return {
      CallExpression(node: Node) {
        if (area !== undefined && isTestCall(node)) {
          titles.push(titleOf(node));
          const method = node.callee?.callee?.property;
          if (method?.name === "each") {
            tables.push({ call: node, method });
          }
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
      "Program:exit"(program: Node) {
        reportTables();
        if (isOfApi) {
          reportDates(program);
        }
      },
    };
  },
};
