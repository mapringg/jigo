import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { expect, onTestFinished, test } from "vitest";

const project = path.join(import.meta.dirname, "browser");
const { XDG_CACHE_HOME = path.join(homedir(), ".cache") } = process.env;

function runInBrowser(
  files: readonly string[],
  settings: Readonly<Record<string, string>> = {},
) {
  const cache = mkdtempSync(path.join(tmpdir(), "jigo-cache-"));
  onTestFinished(() => {
    for (const folder of [cache, path.join(project, ".e2e")]) {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  const { stdout, stderr } = spawnSync(
    process.execPath,
    ["x", "--bun", "--no-install", "e2e", "run", ...files],
    {
      cwd: project,
      encoding: "utf8",
      env: {
        ...process.env,
        XDG_CACHE_HOME: cache,
        ...(process.platform === "linux" && {
          PLAYWRIGHT_BROWSERS_PATH: path.join(XDG_CACHE_HOME, "ms-playwright"),
        }),
        E2E_TELEMETRY_DISABLED: "1",
        NO_COLOR: "1",
        ...settings,
      },
    },
  );
  const said = stdout + stderr;
  const results = [
    ...said.matchAll(
      /^ {3}(?<sign>[✓×]) \|browser\| \S+ > (?<wanted>PASS|FAIL) /gmu,
    ),
  ].map(({ groups }) => `${groups?.sign} ${groups?.wanted}`);
  return { said, results };
}

test("in a real browser, only planned writes leave the page, and a wait ends when nothing moves", () => {
  expect.hasAssertions();
  const { said, results } = runInBrowser(["e2e/home/guard.test.ts"]);
  expect(results, said).toHaveLength(14);
  expect(
    results.filter((result) => result !== "✓ PASS" && result !== "× FAIL"),
    said,
  ).toStrictEqual([]);
  expect(said).toMatch(
    /Stopped DELETE \/orders\/:id\. If the test means to send it, name it at the start: allowWrites\("DELETE \/orders\/:id"\)/u,
  );
  expect(said).toMatch(
    /did not plan: expected \["DELETE \/orders\/:id"\] to equal \[\]/u,
  );
  expect(said).toMatch(/allowWrites does not understand \/orders\./u);
  expect(said).toMatch(/This still moved after 1 seconds: <aside[^>]*>/u);
  const report = readFileSync(path.join(project, ".e2e/report.json"), "utf8");
  expect(report).toMatch(/shop-browser/u);
}, 120_000);

test("in a real browser, an opened page runs before the test goes on, and a page that never runs is named", () => {
  expect.hasAssertions();
  const { said, results } = runInBrowser(["e2e/home/opened.test.ts"]);
  expect(results, said).toHaveLength(11);
  expect(
    results.filter((result) => result !== "✓ PASS" && result !== "× FAIL"),
    said,
  ).toStrictEqual([]);
  expect(said).toMatch(/parts of the opened page that do not run yet/u);
  expect(said).toContain("<button>Order</button>");
  expect(said).toContain("<button>Ready</button>");
  expect(said).toContain(String.raw`<div id=\"root\"></div>`);
}, 120_000);

test("in a real browser, no page of a test leaves this computer, and the address that it asked for is named, also with a proxy in the shell", () => {
  expect.hasAssertions();
  const { said, results } = runInBrowser(["e2e/home/outside.test.ts"], {
    http_proxy: "http://127.0.0.1:9",
    all_proxy: "http://127.0.0.1:9",
    XDG_CURRENT_DESKTOP: "GNOME",
  });
  expect(results, said).toHaveLength(29);
  expect(
    results.filter((result) => result !== "✓ PASS" && result !== "× FAIL"),
    said,
  ).toStrictEqual([]);
  const named = [
    ...said.matchAll(
      /^ASSERTION_FAILED: addresses outside .*\["(?<address>.*)"\]/gmu,
    ),
  ].map(({ groups }) => groups?.address ?? "");
  expect(
    named.toSorted((one, other) => one.localeCompare(other)),
    said,
  ).toStrictEqual([
    "192.0.2.1:80",
    "ask.invalid:443",
    "ask.invalid:443",
    "ask.invalid:443",
    "cut.invalid:443",
    "fe80::1:80",
    "font.invalid:443",
    "frame.invalid:443",
    "helper.invalid:443",
    "keeper.invalid:443",
    "leave.invalid:443",
    expect.stringMatching(/^localhost\.:\d+$/u),
    "move.invalid:443",
    "other.invalid:443",
    "picture.invalid:443",
    "picture.invalid:443",
    "redirect.invalid:443",
    "script.invalid:443",
    "shared.invalid:443",
    "socket.invalid:443",
    "tab.invalid:443",
    "write.invalid:443",
  ]);
  expect(said).not.toMatch(/nobody\.invalid/u);
  expect(said).toMatch(/answerOutside needs a fake on this computer/u);
  expect(said).toMatch(/route\.fetch\(\) would leave this computer for/u);
}, 120_000);

test("in a browser that keeps pages in memory, Back shows a kept page, and both blocks hold", () => {
  expect.hasAssertions();
  const { said, results } = runInBrowser(["e2e/home/kept-pages.test.ts"]);
  expect(results, said).toHaveLength(21);
  expect(
    results.filter((result) => result !== "✓ PASS" && result !== "× FAIL"),
    said,
  ).toStrictEqual([]);
  expect(said).toMatch(
    /did not plan: expected \["DELETE \/orders\/:id"\] to equal \[\]/u,
  );
  expect(said).toMatch(
    /did not plan: expected \["PUT \/orders\/:id"\] to equal \[\]/u,
  );
  expect(said).not.toMatch(/to equal \["(?:POST|PUT|DELETE)/u);
  for (const way of ["ask", "picture", "socket", "helper", "keeper"]) {
    expect(said).toContain(`["${way}.invalid:443"]`);
  }
}, 120_000);

test.each([
  ["that could leave this computer", "open", /made-up address gave: /u],
  [
    "that another proxy holds back",
    "elsewhere",
    /not from jigo's own proxy: [^\n]*ERR_SOCKS_CONNECTION_FAILED/u,
  ],
] as const)(
  "no test runs in a browser %s",
  (_, name, reason) => {
    expect.hasAssertions();
    const { said, results } = runInBrowser([
      "e2e/home/guard.test.ts",
      "--config",
      `${name}.config.ts`,
    ]);
    expect(results, said).toHaveLength(14);
    expect(
      results.filter((result) => result.startsWith("✓")),
      said,
    ).toStrictEqual([]);
    expect(said).toMatch(/This browser could leave this computer/u);
    expect(said).toMatch(reason);
  },
  120_000,
);
