import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { comments } from "../../src/rules/file/comments.ts";
import { layout } from "../../src/rules/file/layout.ts";
import { checked } from "./project.ts";

const FOLDER = path.join(import.meta.dirname, "examples");
const taken = new Set<string>();

function placeOf(template: string, index: number) {
  const file = template.replace("*", `e${index}`);
  const place = taken.has(file)
    ? file.replace(/^(?<app>apps\/\w+)/u, `$<app>-${index}`)
    : file;
  taken.add(place);
  return place;
}

function exampleOf(block: string, index: number) {
  const [head = "", ...files] = block.split(/^@@ /mu);
  return {
    says: [
      ...head.matchAll(/^### (?:(?<times>\d+) x )?(?<says>.+)$/gmu),
    ].flatMap(({ groups }) =>
      Array.from(
        { length: Number(groups?.times ?? 1) },
        () => groups?.says ?? "",
      ),
    ),
    files: files.map((text) => {
      const [template = "", ...lines] = text.trimEnd().split("\n");
      const side = (sign: string) =>
        lines
          .filter((line) => [" ", sign].includes(line.charAt(0)))
          .map((line) => `${line.slice(1)}\n`)
          .join("");
      return {
        file: placeOf(template, index),
        wrong: side("-"),
        right: side("+"),
      };
    }),
  };
}

const examples = readdirSync(FOLDER)
  .flatMap((name) =>
    readFileSync(path.join(FOLDER, name), "utf8").split(
      /^(?=### .*\n(?:###|@@))(?<!### .*\n)/mu,
    ),
  )
  .filter((block) => block.trim() !== "")
  .map((block, index) => exampleOf(block, index));

const fits = (message: string, start: string) =>
  start.endsWith("$")
    ? message === start.slice(0, -1)
    : message.startsWith(start);

const side = (name: "right" | "wrong") =>
  Object.fromEntries(
    examples
      .flatMap(({ files }) => files)
      .filter((each) => each[name] !== "")
      .map((each) => [each.file, each[name]]),
  );

async function countsIn(name: "right" | "wrong") {
  const found = await checked(side(name));
  return examples.flatMap(({ says, files }) =>
    [...new Set(says)].map((start) => {
      const file = files[0]?.file ?? "";
      const count = found.filter(
        (each) => each.file === file && fits(each.message, start),
      ).length;
      const wanted = says.filter((other) => other === start).length;
      return { rule: `${file}: ${count} of ${wanted} ${start}`, count, wanted };
    }),
  );
}

test("each rule reports its wrong example, and not its right one", async () => {
  expect.hasAssertions();
  const [wrong, right] = await Promise.all([
    countsIn("wrong"),
    countsIn("right"),
  ]);
  const silent = wrong.filter(({ count, wanted }) => count < wanted);
  expect(silent.map(({ rule }) => rule)).toStrictEqual([]);
  const loud = right.filter(({ count }) => count > 0);
  expect(loud.map(({ rule }) => rule)).toStrictEqual([]);
});

test("every rule about a file has an example", () => {
  expect.hasAssertions();
  const tables = [
    ...layout.flatMap(({ never, needs, text }) => [never, needs, text]),
    ...Object.values(comments),
  ];
  const rules = new Map(
    tables.flatMap((table) =>
      Object.entries(table ?? {}).map(
        ([pattern, message]) => [`${pattern}\n${message}`, message] as const,
      ),
    ),
  );
  const starts = examples.flatMap(({ says }) => says);
  const missing = [...rules.values()].filter(
    (message, _, all) =>
      starts.filter((start) => fits(message, start)).length <
      all.filter((other) => other === message).length,
  );
  expect([...new Set(missing)]).toStrictEqual([]);
  const unclear = starts.filter(
    (start) =>
      new Set([...rules.values()].filter((each) => fits(each, start))).size > 1,
  );
  expect(unclear).toStrictEqual([]);
});
