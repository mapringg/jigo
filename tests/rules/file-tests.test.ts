import { expect, test } from "vitest";

import {
  API,
  filesIn,
  inOrder,
  inRepo,
  layoutProblems,
  lint,
  plant,
  WEB,
} from "./repo.ts";

const apiTest = `${API}/routes/notes.test.ts`;

test.each([
  [
    "a mocked module",
    apiTest,
    'test("creates a note and lists it"',
    'vi.mock("#/app.ts");\ntest("creates a note and lists it"',
    "Run the real code",
  ],
  [
    "a fixed wait in a test",
    apiTest,
    'test("creates a note and lists it"',
    'await Bun.sleep(5);\ntest("creates a note and lists it"',
    "Await the real event",
  ],
  [
    "a test that is skipped",
    apiTest,
    'test("creates a note and lists it"',
    'test.skipIf(true)("creates a note and lists it"',
    "A test always runs",
  ],
] as const)("refuses %s", async (...[, path, from, to, message]) => {
  expect.hasAssertions();
  await expect(plant(path, from, to)).resolves.toContain(message);
});

test.each([
  [
    "a real clock in a test",
    `${API}/routes/tags.test.ts`,
    'test("a", () => {});\nDate.now();\n',
    "Write the date out",
  ],
  [
    "a fake that catches nothing",
    `${API}/lib/central.fixture.ts`,
    'import { http } from "msw";\n',
    "@mapringg/jigo/fake",
  ],
  [
    "a test helper that calls a service",
    `${API}/lib/stocks.fixture.ts`,
    'import { listStocks } from "#/services/stocks.ts";\n',
    "a test helper may import only jobs",
  ],
  [
    "a test helper that calls a service with a name like a job's",
    `${API}/lib/stocks.fixture.ts`,
    'import { listJobs } from "#/services/list-jobs.ts";\n',
    "a test helper may import only jobs",
  ],
  [
    "a test file without a test",
    `${API}/routes/tags.test.ts`,
    "expect(1).toBe(1);\n",
    "Add a test",
  ],
  [
    "an AI step in a saved test",
    "apps/web/e2e/notes/tags.test.ts",
    'test("a", async ({ agent }) => agent.act("b"));\n',
    "no AI steps",
  ],
  [
    "a unit test in the web app",
    `${WEB}/lib/prices/total.test.ts`,
    'test("a", () => {});\n',
    "There are no unit tests",
  ],
  [
    "a unit test in the API",
    `${API}/services/prices.test.ts`,
    'test("a", () => {});\n',
    "in apps/<api>/src/routes/<resource>.test.ts",
  ],
  [
    "a wait with Bun's sleep",
    "apps/web/e2e/notes/wait.fixture.ts",
    'import { sleep } from "bun";\nexport const wait = async () => sleep(500);\n',
    "Do not wait for a fixed time",
  ],
  [
    "a wait with the global timer",
    "apps/web/e2e/notes/wait.fixture.ts",
    "export const wait = async () => new Promise((done) => globalThis.setTimeout(done, 500));\n",
    "Do not wait for a fixed time",
  ],
  [
    "a wait with a sleep that is taken out of Bun",
    "apps/web/e2e/notes/wait.fixture.ts",
    "const { sleep } = Bun;\nexport const wait = async () => sleep(500);\n",
    "Do not wait for a fixed time",
  ],
  [
    "an address of the app that is put together",
    "apps/web/e2e/notes/open.fixture.ts",
    `export const openNote = async (browser: Browser, id: string) => browser.goto(\`/notes/\${id}\`);\n`,
    "Open a page of the app itself",
  ],
  [
    "an API helper that knows the launcher",
    `${API}/lib/e2e.fixture.ts`,
    'import { launcherService } from "@mapringg/jigo/e2e/launcher";\n',
    "Move this to apps/<app>/e2e/shared/",
  ],
  [
    "a screen test that nobody guards against writes",
    "apps/web/e2e/notes/tags.test.ts",
    'import { test } from "@e2e-dev/web";\ntest("A", async ({ app }) => app.open("/"));\n',
    "Take test from @mapringg/jigo/e2e/browser",
  ],
  [
    "a screen test that waits for a fixed time",
    "apps/web/e2e/notes/tags.test.ts",
    'import { setTimeout as sleep } from "node:timers/promises";\ntest("A", async () => sleep(500));\n',
    "Do not wait for a fixed time",
  ],
  [
    "a fake answer that is late by a fixed time",
    "apps/web/e2e/notes/tags.fixture.ts",
    "export const later = (done: () => void) => setTimeout(done, 500);\n",
    "Do not wait for a fixed time",
  ],
  [
    "a screen helper that names the launcher's file",
    "apps/web/e2e/shared/stack.fixture.ts",
    'export const LAUNCHER = "../../.claude/skills/verify-shop/scripts/app.ts";\n',
    "Ask the launcher with launcherStatus(schema)",
  ],
  [
    "a screen test that opens the app's page by its address",
    "apps/web/e2e/notes/tags.test.ts",
    'test("A", async ({ browser }) => browser.goto("/notes"));\n',
    "Open a page of the app itself with app.open(...)",
  ],
] as const)("refuses %s", async (...[, path, text, message]) => {
  expect.hasAssertions();
  await expect(lint({ [path]: text })).resolves.toContain(message);
});

test("an end-to-end test is in the folder of its page's address", async () => {
  expect.hasAssertions();
  const pages = [
    "apps/web/src/routes/index.tsx",
    "apps/web/src/routes/_app/detail.$id.tsx",
    "apps/web/src/routes/{-$locale}/discovery/messages/route.tsx",
    "apps/web/src/routes/posts_/$id/edit.tsx",
    "apps/web/src/routes/dev/-parts.tsx",
    "apps/mobile/src/app/(app)/index.tsx",
    "apps/mobile/src/app/billing/_layout.tsx",
    "apps/mobile/src/app/(app)/visits/[id].tsx",
    "apps/marketing/src/pages/[locale]/prices.astro",
    "apps/marketing/src/pages/[...slug].astro",
  ];
  const good = [
    "web/e2e/home",
    "web/e2e/detail",
    "web/e2e/discovery/messages",
    "web/e2e/posts/edit",
    "web/e2e/shared",
    "mobile/e2e/home",
    "mobile/e2e/visits",
    "marketing/e2e/home",
    "marketing/e2e/prices",
  ];
  const bad = [
    "marketing/e2e/locale/prices",
    "marketing/e2e/visits",
    "mobile/e2e/billing",
    "web/e2e/detail/id",
    "web/e2e/dev/-parts",
    "web/e2e/discovery",
  ];
  const problems = await inRepo(
    {
      ...Object.fromEntries(pages.map((file) => [file, ""])),
      ...Object.fromEntries(
        [...good, ...bad].map((folder) => [`apps/${folder}/a.test.ts`, ""]),
      ),
      "apps/web/e2e/compare/a.fixture.ts": "",
      "apps/web/e2e/a.test.ts": "",
    },
    layoutProblems,
  );
  const wrong = problems.filter((problem) => problem.includes("/e2e/"));
  expect(filesIn(wrong)).toStrictEqual(
    inOrder([
      ...bad.map((folder) => `apps/${folder}/a.test.ts`),
      "apps/web/e2e/a.test.ts",
      "apps/web/e2e/compare/a.fixture.ts",
    ]),
  );
  expect(wrong.join("\n")).toContain(
    "one of: detail, discovery/messages, home, notes, posts/edit, shared.",
  );
});

test("a mobile test takes test from e2e, because no browser sends its writes", async () => {
  expect.hasAssertions();
  await expect(
    lint({
      "apps/mobile/e2e/home/open.test.ts":
        'import { test } from "e2e";\n\ntest("The app opens", async ({ app }) => app.open("/"));\n',
    }),
  ).resolves.toBe("");
});

test("finds things on a page as a person does", async () => {
  expect.hasAssertions();
  const file = "apps/web/e2e/notes/tags.test.ts";
  const linted = async (selector: string) =>
    lint({
      [file]: `test("A", async ({ browser }) => browser.locator(${selector}));\n`,
    });
  const bad = [
    '"tbody tr"',
    '"main:visible"',
    '"h3"',
    '".card"',
    '"#total"',
    "'[aria-label=\"Close\"]'",
    '"section > dl dd"',
    `\`main li:has(a[href="\${id}"])\``,
    "'main [data-post]'",
    "'[data-label=\"Save a copy\"] .card'",
    `\`[data-post="\${id}"] .card\``,
    `\`[data-post="\${id}"] a\``,
    `\`[data-x="\${id}"] [data-y="\${id}"] td\``,
    '"BUTTON"',
    '".Card"',
    "'[ARIA-LABEL=\"Close\"]'",
  ];
  const good = [
    '"html"',
    "'img[src*=\"images.invalid\"]'",
    '\'input[type="file"][accept=".csv"]\'',
    "'[data-label=\"Save a copy\"]'",
    "\"[data-email='a@b.co']\"",
    '"video"',
    "'input[type=\"file\"]'",
    '"[data-post]:visible"',
    `\`[data-post="\${id}"]\``,
    "'[data-region=\"posts\"] [data-post]'",
    `\`[data-file="\${id}.pdf"]\``,
    `\`[data-post="\${id}"] [data-part="a.b"]\``,
    '\'input[accept=".csv"][type="file"]\'',
    '"svg[role=presentation]"',
    "'[role-id=\"1\"]'",
    "MARK",
  ];
  const [refused, allowed] = await Promise.all([
    Promise.all(bad.map(async (selector) => linted(selector))),
    Promise.all(good.map(async (selector) => linted(selector))),
  ]);
  expect(
    bad.filter(
      (_, index) => refused[index]?.includes("as a person does") !== true,
    ),
  ).toStrictEqual([]);
  expect(good.filter((_, index) => allowed[index] !== "")).toStrictEqual([]);
});

test("a wait inside the page, an address with options, and one in a page that the browser keeps are not refused", async () => {
  expect.hasAssertions();
  const found = await lint({
    "apps/web/e2e/notes/tags.test.ts": `test("A", async ({ browser }) => {
  await browser.goto("/notes", { waitUntil: "commit" });
  await browser.addInitScript(() => {
    setTimeout(() => globalThis.close(), 50);
  });
});test("B", async ({ openKeptPage }) => {
  const page = await openKeptPage(origin);
  await page.goto("/notes");
});
`,
  });
  expect(found).toBe("");
});
