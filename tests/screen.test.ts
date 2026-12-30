import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-screen-"));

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

const BASE_BUTTON = `import { Button as ButtonPrimitive } from "@base-ui/react/button";
import type { VariantProps } from "class-variance-authority";
export const Button = (props: ButtonPrimitive.Props) => <ButtonPrimitive {...props} />;
`;

async function project(files: Record<string, string>) {
  const folder = nodePath.join(root, crypto.randomUUID());
  const all = {
    "bunfig.toml": `[lint]\nconfig = "${CONFIG}"\n`,
    "apps/web/package.json":
      '{ "dependencies": { "@tanstack/react-router": "1.0.0" } }',
    "apps/web/src/components/ui/button.tsx": BASE_BUTTON,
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
  return text.split("\n").filter((line) => line.includes("jigo(screen)"));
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
    "readonly on a prop",
    PART,
    "export function Part({ a }: { readonly a: string }) { return <p>{a}</p>; }",
    "export function Part({ a }: { a: string }) { return <p>{a}</p>; }",
    "Delete readonly",
  ],
  [
    "&& in a screen",
    PART,
    part("{a > 1 && <b />}"),
    part("{a > 1 ? <b /> : null}"),
    "Write x ? <A /> : null",
  ],
  [
    "! with && in a screen",
    PART,
    part("{!shown && <b />}"),
    part("{!shown ? <b /> : null}"),
    "Write x ? <A /> : null",
  ],
  [
    "!== with && in a screen",
    PART,
    part("{(kind ?? '!==') !== 'a' && <b />}"),
    part("{(kind ?? '!==') !== 'a' ? <b /> : null}"),
    "Write x ? <A /> : null",
  ],
  [
    "another name for a Base UI part",
    PART,
    'import { AlertDialog as Base } from "@base-ui/react/alert-dialog";\nexport const Part = (props: Base.Popup.Props) => <Base.Popup {...props}>a</Base.Popup>;\nexport { Base };',
    'import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"; export const Part = (props: AlertDialogPrimitive.Popup.Props) => <AlertDialogPrimitive.Popup {...props}>a</AlertDialogPrimitive.Popup>; export { AlertDialogPrimitive as Base };',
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
    'import { createContext } from "react";\nconst NameContext = createContext(0);\nexport const Part = () => <NameContext.Provider value={1}>a</NameContext.Provider>;',
    'import { createContext } from "react"; const NameContext = createContext(0); export const Part = () => <NameContext value={1}>a</NameContext>;',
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
    "React.ReactNode below a directive",
    PART,
    '"use server";\nexport const Part = ({ a }: { a: React.ReactNode }) => <p>{a}</p>;',
    '"use server"; import type { ReactNode } from "react"; export const Part = ({ a }: { a: ReactNode }) => <p>{a}</p>;',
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
    part("<b aria-busy={!a || b.more > 1 || undefined} />"),
    part("<b aria-busy={!a || b.more > 1} />"),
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
    "a Base UI type under another name, which stays a type",
    PART,
    'import { type Menu as Base } from "@base-ui/react/menu";\nexport type Part = Base.Root.Props;',
    'import { type Menu as MenuPrimitive } from "@base-ui/react/menu"; export type Part = MenuPrimitive.Root.Props;',
    "Name it MenuPrimitive",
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
  [
    "a number with &&, which can show 0",
    PART,
    part("{count && <b />}"),
    "Write x ? <A /> : null",
  ],
  [
    "a prop that is a number with &&",
    PART,
    "export function Part({ a }: { a: number }) { return <p>{a && <b />}</p>; }",
    "Write x ? <A /> : null",
  ],
  [
    "a name that hides a boolean prop",
    PART,
    "export function Part({ a }: { a: boolean }) { return <p title={String(a)}>{list.map((a) => <i>{a && <b />}</i>)}</p>; }",
    "Write x ? <A /> : null",
  ],
  [
    "&& inside a component, which can tell false from null",
    PART,
    part("<List>{a > 1 && <b />}</List>"),
    "Write x ? <A /> : null",
  ],
  [
    "&& as the answer of a component",
    PART,
    "export function Part() { return a > 1 && <b />; }",
    "Write x ? <A /> : null",
  ],
  [
    "a context from another file",
    PART,
    "export const Part = () => <NameContext.Provider value={1}>a</NameContext.Provider>;",
    "Give a context with <X value",
  ],
  [
    "aria-busy with a value that can be null",
    PART,
    "export function Part({ a }: { a: boolean | string | null }) { return <p aria-busy={a || undefined}>a</p>; }",
    "Write aria-busy={x}",
  ],
  [
    "aria-hidden with a text on a component",
    PART,
    part('<Icon aria-hidden="true" />'),
    "Write aria-hidden without a value",
  ],
  [
    "aria-busy that falls back to undefined on a component",
    PART,
    part("<List aria-busy={a || undefined} />"),
    "Write aria-busy={x}",
  ],
  [
    "a button's type under a part that sets a type",
    PART,
    `import { Button } from "#/components/ui/button.tsx";\n${part('<Close type="submit" render={<Button type="button" />} />')}`,
    'Delete type="button"',
  ],
  [
    "a default that uses something of the component",
    PART,
    "export function Part(props: { a?: string }) { const { a = word() } = props; function word() { return 'b'; } return <p>{a}</p>; }",
    "Open the props",
  ],
  [
    "a prop that is called on the props",
    PART,
    "export function Part(props: { label: () => string }) { return <p>{props.label()}</p>; }",
    "Open the props",
  ],
  [
    "the props type of a Base UI part, whose ref differs",
    PART,
    'import { Button as ButtonPrimitive } from "@base-ui/react/button";\nimport type { ComponentProps } from "react";\nexport const Part = (props: ComponentProps<typeof ButtonPrimitive>) => <ButtonPrimitive {...props} />;',
    "Write ButtonPrimitive.Props",
  ],
  [
    "an error's name that is read before it is set",
    LIB,
    'export class PartError extends Error { public constructor() { super("a"); log(this.name); this.name = "PartError"; } }',
    'Write public override name = "X"',
  ],
  [
    "a props type with a name",
    PART,
    "type PartProps = { a: string };\nexport function Part({ a }: PartProps) { return <p>{a}</p>; }",
    "Write the type of the props in the function",
  ],
  [
    "a props type that takes a type",
    PART,
    "type PartProps<T> = { a: T };\nexport function Part<T>({ a }: PartProps<T>) { return <p>{String(a)}</p>; }",
    "Write the type of the props in the function",
  ],
  [
    "props that are opened in the body",
    PART,
    "export function Part(props: { a: string }) { const { a = '-' } = props; return <p>{a}</p>; }",
    "Open the props",
  ],
  [
    "props that are read one by one",
    PART,
    "export function Part(props: { a: string; b: string }) { return <p title={props.b}>{props.a}</p>; }",
    "Open the props",
  ],
  [
    "&& with a prop that is a boolean",
    PART,
    "export function Part({ a = false, b: c }: { a?: boolean; b: boolean | undefined }) { return <p>{a && c && <b />}</p>; }",
    "Write x ? <A /> : null",
  ],
  [
    "&& with a state and a constant that are booleans",
    PART,
    'import { useState } from "react";\nexport function Part() { const [a] = useState(false); const b = a || Boolean(c); return <>{b && <b />}</>; }',
    "Write x ? <A /> : null",
  ],
  [
    "location without globalThis",
    LIB,
    "export const read = () => ({ location, hash: location.hash });",
    "Write globalThis.location",
  ],
  [
    "window",
    LIB,
    "export const read = () => window.innerWidth > 600;",
    "Write globalThis instead of window",
  ],
  [
    "an error that sets its name in the constructor",
    LIB,
    'export class PartError extends Error { public constructor() { super("a"); this.name = "PartError"; } }',
    'Write public override name = "X"',
  ],
  [
    "a context whose name React would take for an HTML element",
    PART,
    'import { createContext } from "react";\nconst userContext = createContext("guest");\nexport const Part = () => <userContext.Provider value="Ana">a</userContext.Provider>;',
    "must start with a capital",
  ],
  [
    "window in code that notices the server",
    LIB,
    'export function read(globalThis: object) { try { return [globalThis, window.location?.href ?? "no link"]; } catch { return "server"; } }',
    "must keep its test for a browser",
  ],
  [
    "a default that shows a part from inside the component",
    PART,
    "export function Part(props: { icon?: Icon }) { const { icon = <Avatar /> } = props; function Avatar() { return <b />; } return <p>{icon}</p>; }",
    "Open the props",
  ],
  [
    "a prop that is called with ! and reads this",
    PART,
    "export function Part(props: { getAnswer?: () => string }) { return <p>{props.getAnswer!()}{(props.getAnswer as () => string)()}</p>; }",
    "Open the props",
  ],
  [
    "props of a component that shows a list",
    PART,
    "export function Part(props: { all: string[] }) { return props.all.map((a) => { return <li key={a}>{a}</li>; }); }",
    "Open the props",
  ],
  [
    "props of a component that shows itself elsewhere",
    PART,
    "export const Part = (props: { a?: string }) => props.a ? createPortal(<p>{props.a}</p>, document.body) : null;",
    "Open the props",
  ],
  [
    "props that a caller may leave out",
    PART,
    "export function Opt(props?: { label: string }) { return <p>{props?.label ?? 'none'}</p>; }",
    "Open the props",
  ],
  [
    "&& with a prop beside one whose name is computed",
    PART,
    'const visible = "count";\nexport function Part({ [visible]: count }: { visible: boolean; count: number }) { return <p>{count && <b />}</p>; }',
    "Write x ? <A /> : null",
  ],
  [
    "&& in a textarea, which writes false as a word",
    PART,
    "export const part = () => <textarea>{a > 1 && b}</textarea>;",
    "Write x ? <A /> : null",
  ],
  [
    "&& with a Boolean of our own",
    PART,
    "const Boolean = Number;\nexport const part = () => <p>{Boolean(a) && <b />}</p>;",
    "Write x ? <A /> : null",
  ],
  [
    "a props type that names a value like the prop",
    PART,
    'const title = "a";\ntype Props = { title: typeof title };\nexport function Card({ title }: Props) { return <p>{title}</p>; }',
    "Write the type of the props in the function",
  ],
  [
    "an error's name after a field that reads it",
    LIB,
    'export class FooError extends Error { public prefix = this.toString(); public constructor() { super("bad"); this.name = "FooError"; } }',
    'Write public override name = "X"',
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
    "a name that the project added to window",
    LIB,
    "export const read = () => [window.dataLayer, window[key]];",
  ],
  [
    "readonly in a type that other code uses too",
    PART,
    "export type PartProps = { readonly a: string };\nexport function Part({ a }: PartProps) { return <p>{a}</p>; }",
  ],
  [
    "a button of our own that only has the same name",
    PART,
    `import { Button } from "#/components/ui/button.tsx";\nexport const part = [Button, (Button: Row) => <Button type="button" />];`,
  ],
  [
    "readonly in a type that is not the props",
    PART,
    "type Row = { readonly a: string };\nexport function Part({ rows, first }: { rows: Row[]; first: { readonly a: string } }) { return <p title={first.a}>{rows.length}</p>; }",
  ],
  [
    "a name in a class that is no error",
    LIB,
    'export class Part { public name: string; public constructor() { this.name = "a"; } }',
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
  [
    "props with two shapes, which nobody can open in the brackets",
    PART,
    "type Both = { a: string } & ({ kind: 'b'; b: string } | { kind: 'c'; c: string });\nexport function Part(props: Both) { return <p>{props.kind === 'b' ? props.b : props.c}</p>; }",
  ],
  [
    "a function with a capital that returns no JSX",
    PART,
    "type Given = { a: Date };\nexport function FormatDate(given: Given) { show(<p />); return given.a.toISOString(); }",
  ],
  [
    "an error's name that is no plain text",
    LIB,
    "export class PartError extends Error { public constructor(name: string) { super('a'); this.name = name; this.name = new.target.name; } }",
  ],
  [
    "an error's name that is set only sometimes",
    LIB,
    'export class PartError extends Error { public constructor(a: boolean) { super("a"); if (a) { this.name = "PartError"; } } }',
  ],
  ["code of an API", "apps/api/src/lib/part.ts", "export const a = location;"],
])("accepts %s", async (_, path, good) => {
  expect.hasAssertions();
  await expect(lint(await project({ [path]: good }))).resolves.toStrictEqual(
    [],
  );
});

const BUTTON_WITH_TYPE = `import { Button } from "#/components/ui/button.tsx";\n${part('<Button type="button">a</Button>')}`;

test.each([
  [
    "submits a form by default",
    'export const Button = ({ type = "submit", ...props }) => <button type={type} {...props} />;',
  ],
  [
    "sets only data-type",
    'export const Button = (props) => <button data-type="button" {...props} />;',
  ],
  [
    "sets the type of another part",
    'export const Button = (props) => <><button {...props} /><Close type="button" /></>;',
  ],
  ["sets no type", "export const Button = (props) => <button {...props} />;"],
  [
    "gives a Base UI button another type",
    'import { Button as Base } from "@base-ui/react/button";\nexport const Button = (props) => <Base type="submit" {...props} />;',
  ],
  [
    "comes from another library",
    'import { Base } from "buttons";\nexport const Button = (props) => <Base {...props} />;',
  ],
])("keeps a type when the shared button %s", async (_, button) => {
  expect.hasAssertions();
  const { found, text } = await repaired(PART, BUTTON_WITH_TYPE, {
    "apps/web/src/components/ui/button.tsx": button,
  });
  expect(found).not.toContain("Delete type=");
  expect(text).toBe(flat(BUTTON_WITH_TYPE));
});

test.each([
  [
    "on its own <button>",
    "export const Button = (props) => <button type='button' {...props} />;",
  ],
  [
    "through Base UI, in single quotes",
    "import { Button as Base } from '@base-ui/react/button';\nexport const Button = (props) => <Base {...props} />;",
  ],
])("deletes a type that the shared button sets %s", async (_, button) => {
  expect.hasAssertions();
  const { text } = await repaired(PART, BUTTON_WITH_TYPE, {
    "apps/web/src/components/ui/button.tsx": button,
  });
  expect(text).not.toContain("type=");
});

const SINGLE_QUOTES = QUERY.replaceAll('"', "'");

test.each([
  [
    "deletes no more than the import, also in single quotes",
    "import { client } from '#/lib/query.ts';\nimport { queryOptions } from '#/lib/query.ts';doSetup(client, queryOptions);",
    `import { queryOptions } from "@tanstack/react-query"; import { client } from '#/lib/query.ts'; doSetup(client, queryOptions);`,
  ],
  [
    "keeps the last import that runs the app's own file",
    'import { queryOptions } from "#/lib/query.ts";\nimport { useMutation } from "#/lib/query.ts";\nimport type { client } from "#/lib/query.ts";\nexport const part = [queryOptions, useMutation] as typeof client;',
    'import { queryOptions } from "#/lib/query.ts"; import { useMutation } from "#/lib/query.ts"; import type { client } from "#/lib/query.ts"; export const part = [queryOptions, useMutation] as typeof client;',
  ],
  [
    "does not take the name of a type for an import that runs the app's own file",
    'import { queryOptions, type Local } from "#/lib/query.ts";\nexport const part: Local = queryOptions;',
    'import { queryOptions, type Local } from "#/lib/query.ts"; export const part: Local = queryOptions;',
  ],
  [
    "moves every name when the file still runs the app's own file",
    'import "#/lib/query.ts";\nimport { queryOptions } from "#/lib/query.ts";\nexport const part = queryOptions;',
    'import { queryOptions } from "@tanstack/react-query"; import "#/lib/query.ts"; export const part = queryOptions;',
  ],
])("%s", async (_, bad, good) => {
  expect.hasAssertions();
  const { found, text } = await repaired(PART, bad, {
    "apps/web/src/lib/query.ts": SINGLE_QUOTES,
  });
  expect(found).toContain('from "@tanstack/react-query", where it comes from');
  expect(text).toBe(good);
});

test.each([
  "apps/web/src/routes/_member/detail.$id.tsx",
  "apps/web/src/routes/signin.tsx",
  "apps/web/src/data/part/part-server.ts",
])("moves an import in %s to a place that its layout allows", async (path) => {
  expect.hasAssertions();
  const cwd = await project({
    [path]:
      'import type { QueryKey } from "#/lib/query.ts";\nexport const part: QueryKey = [];',
    "apps/web/src/lib/query.ts": QUERY,
  });
  await lint(cwd, "--fix", path);
  const all = await Bun.$`${process.execPath} lint -f unix ${path}`
    .cwd(cwd)
    .quiet()
    .nothrow()
    .text();
  await expect(Bun.file(nodePath.join(cwd, path)).text()).resolves.toContain(
    '{ QueryKey } from "@tanstack/react-query"',
  );
  expect(all).toContain("jigo(shape)");
  expect(all).not.toContain("does not import");
});

test("accepts lib/query.ts imported as a whole, also after a comma at the end of its list", async () => {
  expect.hasAssertions();
  const cwd = await project({
    [PART]:
      'import * as all from "#/lib/query.ts";\nimport query from "#/lib/query.ts";\nexport const part = [all, query];',
    "apps/web/src/lib/query.ts":
      'export {\n  queryOptions,\n  useMutation,\n} from "@tanstack/react-query";\n',
  });
  await expect(lint(cwd, PART)).resolves.toStrictEqual([]);
});
