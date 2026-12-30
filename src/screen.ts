import { foldersOf } from "./apps.ts";
import type { Node, Range, Source, Visitor } from "./repairs.ts";
import type { Repair } from "./screen-forms.ts";
import { formHabits } from "./screen-forms.ts";
import { nameHabits } from "./screen-names.ts";
import { propsHabits } from "./screen-props.ts";

type Fix =
  | ((fixer: {
      replaceTextRange: (range: Range, text: string) => unknown;
    }) => unknown)
  | null;
type Context = {
  filename: string;
  cwd: string;
  sourceCode: Source;
  report: (problem: { node: Node; message: string; fix: Fix }) => void;
};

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

export const screen = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, cwd, sourceCode, report }: Context): Visitor {
    const found = SCREENS.exec(filename.slice(cwd.length + 1));
    const app = found?.groups?.app ?? "";
    if (!found || foldersOf("api").includes(app)) {
      return {};
    }
    const say: Repair = (node, message, edit) => {
      const fix: Fix = edit ? (fixer) => fixer.replaceTextRange(...edit) : null;
      report({ node, message, fix });
    };
    return together([
      propsHabits(sourceCode, say),
      formHabits(sourceCode, say, app),
      nameHabits(sourceCode, say, app),
    ]);
  },
};
