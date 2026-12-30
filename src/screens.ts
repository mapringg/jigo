import { foldersOf } from "./apps.ts";
import type { Edit, Fix, Node, Report, Source, Visitor } from "./repairs.ts";
import { formHabits } from "./screen-forms.ts";
import { nameHabits } from "./screen-names.ts";
import { propsHabits } from "./screen-props.ts";

type Context = {
  filename: string;
  cwd: string;
  sourceCode: Source;
  report: (problem: { node: Node; message: string; fix: Fix }) => void;
};

function joined(source: Source, edits: Edit[]): Fix {
  const sorted = edits.toSorted(([a], [b]) => a[0] - b[0] || a[1] - b[1]);
  const start = sorted[0]?.[0][0];
  if (start === undefined) {
    return null;
  }
  let words = "";
  let end = start;
  for (const [range, replacement] of sorted) {
    if (range[0] < end) {
      return null;
    }
    words += source.text.slice(end, range[0]) + replacement;
    [, end] = range;
  }
  return (fixer) => fixer.replaceTextRange([start, end], words);
}

function together(visitors: Visitor[]) {
  const visitor: Visitor = {};
  for (const [selector, visit] of visitors.flatMap((each) =>
    Object.entries(each),
  )) {
    const before = visitor[selector];
    visitor[selector] = (node) => {
      before?.(node);
      visit(node);
    };
  }
  return visitor;
}

const SCREENS = /^(?:apps\/(?<app>[^/]+)|packages\/ui)\/src\//u;

export const screens = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, cwd, sourceCode, report }: Context): Visitor {
    const found = SCREENS.exec(filename.slice(cwd.length + 1));
    const app = found?.groups?.app ?? "";
    if (!found || foldersOf("api").includes(app)) {
      return {};
    }
    const say: Report = (node, message, edits = []) => {
      report({ node, message, fix: joined(sourceCode, edits) });
    };
    const isScreen = filename.endsWith(".tsx");
    return together([
      propsHabits(sourceCode, say, isScreen),
      formHabits(sourceCode, say),
      nameHabits(sourceCode, say, { app, isScreen }),
    ]);
  },
};
