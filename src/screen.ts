import { foldersOf } from "./apps.ts";
import { keysHabits } from "./data-keys.ts";
import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { formHabits } from "./screen-forms.ts";
import { nameHabits } from "./screen-names.ts";
import { propsHabits } from "./screen-props.ts";

type Context = {
  filename: string;
  cwd: string;
  sourceCode: Source;
  report: (problem: { node: Node; message: string }) => void;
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

const SCREENS = /^(?:apps\/(?<app>[^/]+)|packages\/ui)\/src\/(?<file>.+)/u;

export const screen = {
  meta: { type: "problem", schema: [] },
  create({ filename, cwd, sourceCode, report }: Context): Visitor {
    const found = SCREENS.exec(filename.slice(cwd.length + 1));
    const app = found?.groups?.app ?? "";
    if (!found || foldersOf("api").includes(app)) {
      return {};
    }
    const say: Report = (node, message) => report({ node, message });
    return together([
      propsHabits(sourceCode, say),
      formHabits(sourceCode, say, app),
      nameHabits(sourceCode, say, app),
      keysHabits(say, app === "" ? "" : (found.groups?.file ?? "")),
    ]);
  },
};
