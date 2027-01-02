import nodePath from "node:path";

import { expect, test } from "vitest";

import {
  API,
  inOrder,
  inRepo,
  layoutProblems,
  lint,
  repo,
  WEB,
} from "./repo.ts";

const part = (
  className: string,
  imports = 'import { cn } from "#/lib/cn.ts";',
) =>
  `${imports}\n\nexport function NoteTitle({ className, wide }: { className: string; wide: boolean }) {\n  return <h1 className={${className}} />;\n}\n`;

const astro = (name: string) =>
  `apps/marketing/src/components/ui/${name}.astro`;

const PART = `${WEB}/components/interfaces/notes/note-title.tsx`;

const file = (name: string) => `${WEB}/components/interfaces/notes/${name}.tsx`;

test.each([
  'cn("text-title", wide && "w-full", className)',
  `cn("text-title", SIZES[\`size-\${wide}\`])`,
  "className",
  "`text-title`",
  `titleOf(\`\${wide}\`)`,
])("class names joined with cn have no problems: %s", async (className) => {
  expect.hasAssertions();
  await expect(lint({ [PART]: part(className) })).resolves.toBe("");
});

test.each([
  `\`text-title \${className}\``,
  `\`text-title \${wide ? 'w-full' : ''}\``,
  "'text-title ' + className",
  '["text-title", className].join(" ")',
  `cva(\`text-title \${SIZE}\`)()`,
  `cva("flex", { variants: { size: { sm: \`h-1 \${SIZE}\` } } })()`,
])("class names joined in another way are refused: %s", async (className) => {
  expect.hasAssertions();
  await expect(lint({ [PART]: part(className) })).resolves.toContain(
    'Join class names with cn("...", isOpen && "...", className)',
  );
});

test.each([
  ["a sum in a condition", 'index + 1 === count ? "pb-0" : "pb-2"'],
  [
    "a text that is compared",
    '["Ada", className].join(" ") === "Ada L" ? "pb-0" : "pb-2"',
  ],
  [
    "a text whose length is compared",
    '["Ada", className].join(" ").length > 20 ? "pb-0" : "pb-2"',
  ],
  ["a sum in a text's index", "SIZES[index + 1]"],
  ["one class with a value", `cn("icon", \`icon-\${className}\`)`],
  ["one class with a value at its end", '"language-" + className'],
  ["one value in a text", `cn(\`\${className}\`)`],
])("%s is not a joined class name", async (_, className) => {
  expect.hasAssertions();
  await expect(lint({ [PART]: part(className) })).resolves.toBe("");
});

test("a server's own className is no class name of a screen", async () => {
  expect.hasAssertions();
  const code = `export const metric = (kind: string) => ({\n  className: \`jigo_\${kind}\`,\n});\n`;
  await expect(
    lint({ [`${API}/lib/metrics.ts`]: code }),
  ).resolves.not.toContain("Join class names");
});

test.each([
  'import { cn } from "cn";',
  'import { cn } from "@repo/ui/cn";',
  'import { clsx } from "clsx";',
  'import { twMerge } from "tailwind-merge";',
  'export { cn } from "cn";',
])("cn comes from one file: %s", async (imports) => {
  expect.hasAssertions();
  await expect(
    lint({ [PART]: part("cn(className)", imports) }),
  ).resolves.toContain('Import { cn } from "#/lib/cn.ts"');
});

test("a part may take the type of class names from clsx, and a prop may end in Class", async () => {
  expect.hasAssertions();
  const text = await lint({
    [PART]: `import type { ClassValue } from "clsx";\n${part("cn(className)").replace("/>;", `/>;\n}\nexport type Names = ClassValue;\nexport function Trip({ seat }: { seat: string }) {\n  return <Seat travelClass={\`\${seat} class\`} />;`)}`,
  });
  expect(text).not.toMatch(/jigo\(class\)/u);
});

test("fix takes cn from its one file, but leaves another cn, and an import that brings more", async () => {
  expect.hasAssertions();
  const use = (from: string) =>
    part("cn(className)", `import { cn } from "${from}";`);
  const mixed = part(
    "cn(className)",
    'import { cn, wide } from "#/lib/utils.ts";',
  );
  const chinese = part(
    "className",
    'import { cn as chinese } from "#/lib/locales.ts";',
  );
  const cwd = await repo({
    [`${WEB}/lib/utils.ts`]: 'export { cn } from "cn";\n',
    [`${WEB}/lib/built.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport function cn(...all: string[]) {\n  return twMerge(clsx(all));\n}\n',
    [`${WEB}/lib/extended.ts`]:
      'import { clsx } from "clsx";\nimport { extendTailwindMerge } from "tailwind-merge";\nconst twMerge = extendTailwindMerge({ extend: { theme: { text: ["fluid"] } } });\nexport function cn(...all: string[]) {\n  return twMerge(clsx(all));\n}\n',
    [file("extended")]: use("#/lib/extended.ts"),
    [`${WEB}/lib/arrow.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport const cn = (...all: string[]): string => twMerge(clsx(all));\n',
    [`${WEB}/lib/renamed.ts`]:
      'import { cn } from "#/lib/cn.ts";\nconst framed = (...all: string[]) => cn("border", ...all);\nexport { framed as cn };\n',
    [`${WEB}/lib/more.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport function cn(...all: string[]) {\n  return twMerge(clsx("border", all));\n}\n',
    [`${WEB}/lib/other.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "./framed.ts";\nexport function cn(...all: string[]) {\n  return twMerge(clsx(all));\n}\n',
    [file("d")]: use("#/lib/arrow.ts"),
    [file("shared")]: use("@repo/ui/cn"),
    [file("renamed")]: use("#/lib/renamed.ts"),
    [file("more")]: use("#/lib/more.ts"),
    [file("other")]: use("#/lib/other.ts"),
    [`${WEB}/lib/locales.ts`]: 'export const cn = "zh-CN";\n',
    [`${WEB}/lib/framed.ts`]:
      'import { cn as merge } from "#/lib/cn.ts";\nexport function cn(...all: string[]) {\n  return merge("framed", all);\n}\n',
    [`${WEB}/lib/folder/index.ts`]: 'export { cn } from "cn";\n',
    [file("framed")]: use("#/lib/framed.ts"),
    [file("folder")]: use("#/lib/folder"),
    [file("a")]: use("cn"),
    [file("b")]: use("#/lib/utils.ts"),
    [file("c")]: use("../../../lib/built.ts"),
    [file("mixed")]: mixed,
    [file("chinese")]: chinese,
  });
  const { stdout } = await Bun.$`${process.execPath} lint --fix -f unix`
    .cwd(cwd)
    .quiet()
    .nothrow();
  const now = async (names: string[]) =>
    Promise.all(
      names.map(async (name) =>
        Bun.file(nodePath.join(cwd, file(name))).text(),
      ),
    );
  const right = use("#/lib/cn.ts");
  await expect(now(["a", "b", "c", "d"])).resolves.toStrictEqual([
    right,
    right,
    right,
    right,
  ]);
  await expect(now(["mixed", "chinese", "folder"])).resolves.toStrictEqual([
    mixed,
    chinese,
    use("#/lib/folder"),
  ]);
  const own = ["extended", "framed", "renamed", "more", "other"];
  await expect(now([...own, "shared"])).resolves.toStrictEqual([
    ...own.map((name) => use(`#/lib/${name}.ts`)),
    use("@repo/ui/cn"),
  ]);
  const text = stdout.toString();
  expect(text).not.toContain("Error running JS plugin");
  const reported = text.matchAll(/notes\/(?<name>\w+)\.tsx.*Import \{ cn \}/gu);
  expect(
    inOrder([...reported].map(({ groups }) => groups?.name ?? "")),
  ).toStrictEqual(inOrder([...own, "shared", "mixed"]));
});

test("a class name in an .astro file is joined with class:list", async () => {
  expect.hasAssertions();
  const bad = [
    `class={\`flex \${wide}\`}`,
    `class={ \`flex \${wide}\`}`,
    `class={wide ? \`flex \${wide}\` : ""}`,
    'class={["flex", extra].join(" ")}',
    'class={"flex " + extra}',
    'class={extra + " flex"}',
    'class={[a, wide && "b"].filter((each) => each).join(" ")}',
    `class:list={[wide === "a" && \`flex \${wide}\`]}`,
  ];
  const good = [
    'class:list={["flex", wide && "w-full"]}',
    `class={wide} title={\`a \${wide}\`}`,
    'class={wide} title={"a " + wide}',
    'class={index + 1 === count ? "pb-0" : "pb-2"}',
    'class={SIZES[wide]} title={["a", wide].join(" ")}',
    `class:list={["a", path === \`/\${wide}\` && "b"]}`,
    `class={path === \`/\${wide}\` ? "a" : "b"}`,
    'class:list={[KEYS.join(" ") === "" && "b"]}',
    'class={KEYS.join(" ") === "" ? "a" : "b"}',
    'class:list={[tag === prefix + "-on" && "b"]}',
    'class={tag === prefix + "-on" ? "a" : "b"}',
    `class={\`language-\${wide}\`}`,
    `class:list={["icon", \`icon-\${wide ? "a b" : "c"}-x\`]}`,
    'class={"icon-" + wide}',
    `class={getSizes()[\`size-\${wide}\`]}`,
    `class={sizeOf("a", \`\${wide}-b\`, 1)}`,
  ];
  const files: Record<string, string> = {};
  for (const [index, code] of bad.entries()) {
    files[astro(`bad-${index}`)] = `<p ${code}></p>\n`;
  }
  for (const [index, code] of good.entries()) {
    files[astro(`good-${index}`)] = `<p ${code}></p>\n`;
  }
  const problems = await inRepo(files, layoutProblems);
  expect(inOrder(problems)).toStrictEqual(
    bad.map(
      (_, index) =>
        `${astro(`bad-${index}`)}: Join class names with class:list={[...]}.`,
    ),
  );
});
