import { deepEqual, equal, match } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const project = join(import.meta.dirname, "browser");

test("in a real browser, only planned writes leave the page, and a wait ends when nothing moves", { timeout: 60_000 }, (t) => {
  t.after(() => rmSync(join(project, ".e2e"), { recursive: true, force: true }));
  const { stdout, stderr } = spawnSync(process.execPath, ["x", "--bun", "--no-install", "e2e", "run"], {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, E2E_TELEMETRY_DISABLED: "1", NO_COLOR: "1" },
  });
  const said = stdout + stderr;
  const results = [...said.matchAll(/^ {3}([✓×]) \|browser\| \S+ > (PASS|FAIL) /gmu)].map(([, sign, wanted]) => [sign, wanted]);
  equal(results.length, 6, said);
  deepEqual(results.filter(([sign, wanted]) => (sign === "✓") !== (wanted === "PASS")), [], said);
  match(said, /Stopped DELETE \/orders\/:id\. If the test means to send it, name it at the start: allowWrites\("DELETE \/orders\/:id"\)/u);
  match(said, /did not plan: expected \["DELETE \/orders\/:id"\] to equal \[\]/u);
  match(said, /allowWrites does not understand \/orders\./u);
  match(said, /Something on the page still moved after 1 seconds\./u);
  const report = readFileSync(join(project, ".e2e/report.json"), "utf8");
  match(report, /shop-browser/u);
});
