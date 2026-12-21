import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks parameter types, feature props and direct route forwarding", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx": "type TaskProps={input:Promise<TaskParams>}; function load(params){}",
    "apps/web/src/components/list.tsx": "function List({searchParams:query}){return <Rows params={query}/>;}",
    "apps/web/src/app/page.tsx": "const view=<Row params={params} searchParams={query}/>;",
    "apps/web/src/features/task/task.test.tsx": "test.each(rows)(({params})=>check(params));",
  });
  deepEqual(ruleFiles(result, "no-route-props-in-features"), [
    "apps/web/src/app/page.tsx",
    "apps/web/src/components/list.tsx",
    "apps/web/src/components/list.tsx",
    "apps/web/src/features/task/task.tsx",
    "apps/web/src/features/task/task.tsx",
  ]);
});

test("no-route-props-in-features fails the bad example and passes the good one", (t) =>
  examples(t, "no-route-props-in-features", {
    bad: {
      "apps/web/src/features/task/task.tsx": `export function Task({ params }: TaskProps) {
    return <Row id={params.id} />;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task.tsx": `export function Task({ id }: TaskProps) {
    return <Row id={id} />;
  }
  `,
    },
  }));
