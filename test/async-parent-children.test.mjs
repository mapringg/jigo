import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles } from "./lint.mjs";

test("An async parent can delay its children while it waits for data", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/frame.tsx":
      "export async function Frame({ children }) { await load(); return <main>{children}</main>; }",
    "apps/web/src/features/task/frame.test.tsx":
      "export async function Frame({ children }) { await load(); return <main>{children}</main>; }",
    "apps/liff/src/features/task/frame.tsx":
      "export async function Frame({ children }) { await load(); return <main>{children}</main>; }",
    "apps/web/src/features/task/client.tsx": '"use client"; async function Box(){return <div>{children}</div>}',
    "apps/web/src/app/layout.tsx": "export default async function Layout(props){return <>{props.children}</>}",
    "apps/web/src/features/task/render.tsx": "async function render(){return <Box value={children}/>}",
  });
  deepEqual(ruleFiles(result, "async-parent-children"), [
    "apps/web/src/app/layout.tsx",
    "apps/web/src/features/task/frame.tsx",
  ]);
});
