import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, onTestFinished, test } from "vitest";

const project = path.join(import.meta.dirname, "browser");

test("in a real browser, only planned writes leave the page, and a wait ends when nothing moves", () => {
  expect.hasAssertions();
  const cache = mkdtempSync(path.join(tmpdir(), "jigo-cache-"));
  onTestFinished(() => {
    for (const folder of [cache, path.join(project, ".e2e")]) {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  const { stdout, stderr } = spawnSync(
    process.execPath,
    ["x", "--bun", "--no-install", "e2e", "run"],
    {
      cwd: project,
      encoding: "utf8",
      env: {
        ...process.env,
        XDG_CACHE_HOME: cache,
        E2E_TELEMETRY_DISABLED: "1",
        NO_COLOR: "1",
      },
    },
  );
  const said = stdout + stderr;
  const results = [
    ...said.matchAll(
      /^ {3}(?<sign>[✓×]) \|browser\| \S+ > (?<wanted>PASS|FAIL) /gmu,
    ),
  ].map(({ groups }) => `${groups?.sign} ${groups?.wanted}`);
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
}, 60_000);
