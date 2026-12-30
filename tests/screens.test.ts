import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-screens-"));

afterAll(async () => rm(root, { recursive: true }));

const CONFIG = nodePath.join(
  import.meta.dirname,
  "shape-only/oxlint.config.ts",
);
const PART = "apps/web/src/components/ui/part.tsx";
const LIB = "apps/web/src/lib/part.ts";
const QUERY = `import { QueryClient } from "@tanstack/react-query";
export { queryOptions, useMutation } from "@tanstack/react-query";
export type { QueryKey } from "@tanstack/react-query";
export const client = new QueryClient();
`;

async function project(files: Record<string, string>) {
  const folder = nodePath.join(root, crypto.randomUUID());
  const all = {
    "bunfig.toml": `[lint]\nconfig = "${CONFIG}"\n`,
    "apps/web/package.json":
      '{ "dependencies": { "@tanstack/react-router": "1.0.0" } }',
    "apps/api/package.json": '{ "dependencies": { "hono": "1.0.0" } }',
    ...files,
  };
  await Promise.all(
    Object.entries(all).map(async ([path, text]) =>
      Bun.write(nodePath.join(folder, path), text),
    ),
  );
  return folder;
}

async function lint(cwd: string, ...args: string[]) {
  const text = await Bun.$`${process.execPath} lint -f unix ${args}`
    .cwd(cwd)
    .quiet()
    .nothrow()
    .text();
  return text.split("\n").filter((line) => line.includes("jigo(screens)"));
}

const flat = (text: string) => text.replaceAll(/\s+/gu, " ").trim();

async function repaired(path: string, bad: string, more = {}) {
  const cwd = await project({ [path]: bad, ...more });
  const found = await lint(cwd);
  await lint(cwd, "--fix", path);
  await lint(cwd, "--fix", path);
  const left = await lint(cwd, path);
  const text = await Bun.file(nodePath.join(cwd, path)).text();
  return { found: found.join("\n"), left, text: flat(text) };
}

const part = (body: string) => `export const part = () => <p>${body}</p>;`;

test.each([
  [
    "a props type with a name",
    PART,
    "type PartProps = { a: string };\nexport function Part({ a }: PartProps) { return <p>{a}</p>; }",
    "export function Part({ a }: { a: string }) { return <p>{a}</p>; }",
    "Write the type of the props in the function",
  ],
  [
    "a props type that takes a type",
    PART,
    "type PartProps<T> = { a: T };\nexport function Part<T>({ a }: PartProps<T>) { return <p>{String(a)}</p>; }",
    "export function Part<T>({ a }: { a: T }) { return <p>{String(a)}</p>; }",
    "Write the type of the props in the function",
  ],
  [
    "props that are opened in the body",
    PART,
    "export function Part(props: { a: string }) { const { a = '-' } = props; return <p>{a}</p>; }",
    "export function Part({ a = '-' }: { a: string }) { return <p>{a}</p>; }",
    "Open the props",
  ],
  [
    "props that are read one by one",
    PART,
    "export function Part(props: { a: string; b: string }) { return <p title={props.b}>{props.a}</p>; }",
    "export function Part({ b, a }: { a: string; b: string }) { return <p title={b}>{a}</p>; }",
    "Open the props",
  ],
  [
    "readonly on a prop",
    PART,
    "export function Part({ a }: { readonly a: string }) { return <p>{a}</p>; }",
    "export function Part({ a }: { a: string }) { return <p>{a}</p>; }",
    "Delete readonly",
  ],
  [
    "&& in a screen",
    PART,
    part("{shown && <b />}"),
    part("{shown ? <b /> : null}"),
    "Write x ? <A /> : null",
  ],
  [
    "! with && in a screen",
    PART,
    part("{!shown && <b />}"),
    part("{shown ? null : <b />}"),
    "Write x ? <A /> : null",
  ],
  [
    "!== with && in a screen",
    PART,
    part("{(kind ?? '!==') !== 'a' && <b />}"),
    part("{(kind ?? '!==') === 'a' ? null : <b />}"),
    "Write x ? <A /> : null",
  ],
  [
    "&& as the answer of a component",
    PART,
    "export function Part() { return shown && <b />; }",
    "export function Part() { return shown ? <b /> : null; }",
    "Write x ? <A /> : null",
  ],
  [
    "another name for a Base UI part",
    PART,
    'import { AlertDialog as Base } from "@base-ui/react/alert-dialog";\nimport type { ComponentProps, ReactNode } from "react";\nexport const Part = ({ end, ...props }: ComponentProps<typeof Base.Popup> & { end: ReactNode }) => <Base.Popup {...props}>{end}</Base.Popup>;',
    'import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"; import type { ReactNode } from "react"; export const Part = ({ end, ...props }: AlertDialogPrimitive.Popup.Props & { end: ReactNode }) => <AlertDialogPrimitive.Popup {...props}>{end}</AlertDialogPrimitive.Popup>;',
    "Name it AlertDialogPrimitive",
  ],
  [
    "useContext",
    PART,
    'import { useContext } from "react";\nexport const Part = () => <p>{useContext(NameContext)}</p>;',
    'import { use } from "react"; export const Part = () => <p>{use(NameContext)}</p>;',
    "Read a context with use(X)",
  ],
  [
    "a context's provider",
    PART,
    "export const Part = () => <NameContext.Provider value={1}>a</NameContext.Provider>;",
    "export const Part = () => <NameContext value={1}>a</NameContext>;",
    "Give a context with <X value",
  ],
  [
    "use client",
    "packages/ui/src/components/part.tsx",
    `"use client";\n${part("a")}`,
    part("a"),
    'Delete "use client"',
  ],
  [
    "React.ReactNode",
    PART,
    "export const Part = ({ a, b }: { a: React.ReactNode; b: React.ReactNode }) => <p>{a}{b}</p>;",
    'import type { ReactNode } from "react"; export const Part = ({ a, b }: { a: ReactNode; b: ReactNode }) => <p>{a}{b}</p>;',
    "Import the type by its name",
  ],
  [
    "aria-hidden with a text",
    PART,
    part('<b aria-hidden="true" />'),
    part("<b aria-hidden />"),
    "Write aria-hidden without a value",
  ],
  [
    "aria-busy that falls back to undefined",
    PART,
    part("<b aria-busy={a || b || undefined} />"),
    part("<b aria-busy={a || b} />"),
    "Write aria-busy={x}",
  ],
  [
    "a type that the shared button already sets",
    PART,
    `import { Button } from "#/components/ui/button.tsx";\n${part('<Button type="button" size="sm">a</Button>')}`,
    `import { Button } from "#/components/ui/button.tsx"; ${part('<Button size="sm">a</Button>')}`,
    'Delete type="button"',
  ],
  [
    "location without globalThis",
    LIB,
    "export const read = () => ({ location, hash: location.hash });",
    "export const read = () => ({ location: globalThis.location, hash: globalThis.location.hash });",
    "Write globalThis.location",
  ],
  [
    "window",
    LIB,
    "export const read = () => window.innerWidth;",
    "export const read = () => globalThis.innerWidth;",
    "Write globalThis instead of window",
  ],
  [
    "an error that sets its name in the constructor",
    LIB,
    'export class PartError extends Error { public constructor() { super("a"); this.name = "PartError"; } }',
    'export class PartError extends Error { public override name = "PartError"; public constructor() { super("a"); } }',
    'Write public override name = "X"',
  ],
])("repairs %s", async (...[, path, bad, good, message]) => {
  expect.hasAssertions();
  const { found, left, text } = await repaired(path, bad);
  expect(found).toContain(message);
  expect(text).toBe(good);
  expect(left).toStrictEqual([]);
});

test("takes the names of React Query from the library, and keeps the app's own", async () => {
  expect.hasAssertions();
  const { found, text } = await repaired(
    PART,
    'import { client, queryOptions, useMutation as change } from "#/lib/query.ts";\nimport type { QueryKey } from "#/lib/query.ts";\nexport const part = [client, queryOptions, change] satisfies QueryKey;',
    { "apps/web/src/lib/query.ts": QUERY },
  );
  expect(found).toContain('Import queryOptions, useMutation from "@tanstack');
  expect(found).toContain("lib/query.ts:2:1: Delete this line");
  expect(text).toBe(
    'import type { QueryKey } from "@tanstack/react-query"; import { queryOptions, useMutation as change } from "@tanstack/react-query"; import { client } from "#/lib/query.ts"; export const part = [client, queryOptions, change] satisfies QueryKey;',
  );
});

test.each([
  [
    "&& in the value of a prop, which can tell false from null",
    PART,
    part("<b title={shown && <i />} />"),
    "Write x ? <A /> : null",
  ],
  [
    "a name that the file already uses",
    PART,
    'import { Menu } from "@base-ui/react/menu";\nconst MenuPrimitive = 1;\nexport const part = [Menu, MenuPrimitive];',
    "Name it MenuPrimitive",
  ],
  [
    "props whose name the file already uses",
    PART,
    'const a = "b";\nexport function Part(props: { a: string }) { return <p title={a}>{props.a}</p>; }',
    "Open the props",
  ],
  [
    "a search that the router should read",
    PART,
    part("{location.search}"),
    "Write globalThis.location",
  ],
  [
    "a new address through window",
    LIB,
    'export const leave = () => { window.location = "/"; };',
    "Write globalThis instead of window",
  ],
])("refuses but does not repair %s", async (...[, path, bad, message]) => {
  expect.hasAssertions();
  const { found, text } = await repaired(path, bad);
  expect(found).toContain(message);
  expect(text).toBe(flat(bad));
});

test.each([
  [
    "true or false as the value of a prop",
    PART,
    part("<b hidden={shown && ready} />"),
  ],
  [
    "a component that passes all its props on",
    PART,
    "export function Part(props: { a: string }) { return <b {...props} />; }",
  ],
  [
    "a type that the button may get from its caller",
    PART,
    `import { Button } from "#/components/ui/button.tsx";\n${part('<Button {...rest} type="button" />')}`,
  ],
  [
    "a plain button, which submits a form without a type",
    PART,
    part('<button type="button">a</button>'),
  ],
  [
    "a variable of our own that is called location",
    LIB,
    "export const read = (location: { hash: string }) => location.hash;",
  ],
  [
    "readonly outside a screen",
    LIB,
    "export type Part = { readonly a: string };",
  ],
  ["code of an API", "apps/api/src/lib/part.ts", "export const a = location;"],
])("accepts %s", async (_, path, good) => {
  expect.hasAssertions();
  await expect(lint(await project({ [path]: good }))).resolves.toStrictEqual(
    [],
  );
});
