import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("Visible content needs a skeleton while it loads", (t) => {
  const result = lint(t, {
    "apps/web/src/app/page.tsx": "export default function Page(){return <Section fallback={null}><Tasks /></Section>;}",
    "apps/web/src/app/page.test.tsx":
      "export default function Page(){return <Section fallback={null}><Tasks /></Section>;}",
    "apps/liff/src/app/page.tsx":
      "export default function Page(){return <Section fallback={null}><Tasks /></Section>;}",
    "apps/web/src/app/layout.tsx": "<Section fallback={null}><NavigationSessionSync/></Section>",
    "apps/web/src/app/template.tsx": "<Section fallback={null}><SessionGuard/></Section>",
    "apps/web/src/app/login/page.tsx": "<Suspense fallback={null}><FirstRedirect/><AuthGate/></Suspense>",
    "apps/web/src/app/feed/page.tsx": "<React.Suspense fallback={null}><AuthGate/><Feed/></React.Suspense>",
    "apps/web/src/components/ordered-reveal-slots.tsx": "<Section fallback={null}>{slot}</Section>",
    "apps/web/src/app/tasks/page.tsx": "<Suspense fallback={<Skeleton/>}><Tasks/></Suspense>",
    "apps/web/src/components/bar.tsx": "<Section fallback={null}><RouteChromeFlags/></Section>",
  });
  deepEqual(ruleFiles(result, "no-null-fallback"), ["apps/web/src/app/feed/page.tsx", "apps/web/src/app/page.tsx"]);
});

test("no-null-fallback fails the bad example and passes the good one", (t) =>
  examples(t, "no-null-fallback", {
    bad: {
      "apps/web/src/app/page.tsx": `export default function Page() {
    return (
      <Section fallback={null}>
        <Tasks />
      </Section>
    );
  }
  `,
    },
    good: {
      "apps/web/src/app/page.tsx": `export default function Page() {
    return (
      <Section fallback={<TasksSkeleton />}>
        <Tasks />
      </Section>
    );
  }
  `,
    },
  }));
