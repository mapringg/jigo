import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles } from "./lint.mjs";

test("checks component props without renaming callbacks or framework parameters", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      "interface TaskProps { load: Promise<string>; loadPromise: Promise<string>; save:()=>Promise<void> }",
    "apps/web/src/components/list.tsx":
      "function List({rows}: {rows:Promise<Row[]>}){const state: { pending: Promise<void> } = useState(); return null;}",
    "apps/web/src/app/api/tasks/route.ts":
      "export async function POST(req: Request, { params }: { params: Promise<Params> }){}",
    "apps/web/src/app/page.tsx": "export default function Page({params}: {params:Promise<Params>}){return null;}",
  });
  deepEqual(ruleFiles(result, "promise-prop-suffix"), [
    "apps/web/src/components/list.tsx",
    "apps/web/src/features/task/task.tsx",
  ]);
});
