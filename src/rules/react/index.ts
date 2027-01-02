import { foldersOf } from "../helpers/apps.ts";
import type { Report, Source, Visitor } from "../helpers/repairs.ts";
import { classHabits } from "./class-names.ts";
import { keysHabits } from "./data-keys.ts";
import { formHabits } from "./forms.ts";
import { nameHabits } from "./names.ts";
import { propsHabits } from "./props.ts";

type Context = Parameters<typeof classHabits>[0] & { sourceCode: Source };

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

export const react = {
  meta: { type: "problem", fixable: "code", schema: [] },
  create(context: Context): Visitor {
    const { filename, cwd, sourceCode, report } = context;
    const found = SCREENS.exec(filename.slice(cwd.length + 1));
    const app = found?.groups?.app ?? "";
    if (!found || foldersOf("api").includes(app)) {
      return {};
    }
    const say: Report = (node, message) => report({ node, message });
    return together([
      classHabits(context),
      propsHabits(sourceCode, say),
      formHabits(say, app),
      nameHabits(sourceCode, say),
      keysHabits(say, app === "" ? "" : (found.groups?.file ?? "")),
    ]);
  },
};
