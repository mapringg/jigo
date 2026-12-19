import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles } from "./lint.mjs";

test("allows dynamic skeletons and additional markup", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      "function TaskSkeleton(){return <ListSkeleton dense rows={3}/>;} const PageSkeleton=()=> <ListSkeleton/>;",
    "apps/web/src/components/list.tsx":
      "const RowSkeleton=({count})=><ListSkeleton rows={count}/>; function ListSkeleton(){return <RootSkeleton><span/></RootSkeleton>;}",
  });
  deepEqual(ruleFiles(result, "no-alias-skeleton"), [
    "apps/web/src/features/task/task.tsx",
    "apps/web/src/features/task/task.tsx",
  ]);
});
