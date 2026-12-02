import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only } from "./lint.mjs";

test("public route lists live only in the public-routes module, whatever their name", (t) => {
  const result = lint(t, {
    "apps/api/src/middleware/public-routes.ts": 'export const publicRoutes = ["/api/sessions"];\n',
    "apps/api/src/middleware/auth.ts":
      'const open = ["/api/health"];\nexport const isOpen = (path: string) => open.includes(path);\n',
    "apps/api/src/app.ts": 'export const skip = (path: string) => ["/api/docs", "/api/spec"].includes(path);\n',
    "apps/api/src/lib/format.ts": 'export const parts = ["a", "/b"];\n',
    "apps/api/src/features/notes/routes.test.ts": 'export const paths = ["/api/notes"];\n',
  });
  deepEqual(
    only(result, "no-public-routes")
      .map((item) => item.file)
      .sort(),
    ["apps/api/src/app.ts", "apps/api/src/middleware/auth.ts"],
  );
});
