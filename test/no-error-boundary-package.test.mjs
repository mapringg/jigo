import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint } from "./lint.mjs";

test("Next apps catch errors with Section instead of react-error-boundary", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-panel.tsx":
      'import { ErrorBoundary } from "react-error-boundary";\nexport const Panel = ErrorBoundary;\n',
    "apps/liff/src/features/task/task-panel.tsx":
      'import { ErrorBoundary } from "react-error-boundary";\nexport const Panel = ErrorBoundary;\n',
  });
  deepEqual(filesWith(result, "no-error-boundary-package"), ["apps/web/src/features/task/task-panel.tsx"]);
});
