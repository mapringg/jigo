import { inCommand, OWN_FOLDER } from "./everywhere.ts";

const LAUNCHER_OPTION =
  "Property:matches([key.name=/^(build|built|dev|copies|lanes)$/], [key.value=/^(build|built|dev|copies|lanes)$/]):has(Property[key.name='type'])";

const LISTS = [
  "CallExpression[callee.name='runApp'] > ObjectExpression > Property[key.name='options']",
  "VariableDeclarator[id.name='options']",
].flatMap((place) => [
  place,
  `${place} > TSAsExpression`,
  `${place} > TSSatisfiesExpression`,
]);

export const noOwnLauncher = {
  [LISTS.map(
    (place) => `${place} > ObjectExpression > ${LAUNCHER_OPTION}`,
  ).join(", ")]:
    "Delete this option. runApp builds by default, and knows --dev and --copies. Give a service build and dev beside its command.",
};

const renamed = (modules: string, usual: string) =>
  `Program:has(ImportDeclaration[importKind!='type'][source.value=/^${modules}$/] > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier):not([local.name=/^${usual}$/]))`;

const RENAMED_HTTP = renamed(
  "(node:)?(https?|http2|net)",
  "(https?|http2|net)",
);

export const noOwnServer = (message: string) => ({
  [`${RENAMED_HTTP} CallExpression[callee.property.name=/^create(Secure)?Server$/], ${RENAMED_HTTP} NewExpression[callee.property.name='Server'], ${renamed("bun", "Bun")} CallExpression[callee.property.name=/^(serve|listen)$/]`]:
    message,
  "ImportDeclaration[importKind!='type'][source.value=/^(bun|@hono\\/node-server|(node:)?(https?|http2|net))$/] > ImportSpecifier[importKind!='type'][imported.name=/^(createServer|createSecureServer|serve|listen|Server)$/], CallExpression[callee.object.name=/^(https?|http2|net)$/][callee.property.name=/^create(Secure)?Server$/], NewExpression[callee.object.name=/^(https?|http2|net)$/][callee.property.name='Server'], CallExpression[callee.object.name='Bun'][callee.property.name=/^(serve|listen)$/]":
    message,
});

export const noOwnProcess = {
  "ImportDeclaration[source.value=/^(bun|(node:)?child_process)$/] > ImportSpecifier[imported.name=/^(spawn|fork)$/], CallExpression[callee.property.name=/^(spawn|fork)$/]:not(MemberExpression[property.name=/^(exited|stdout)$/] > CallExpression)":
    "Name this program as a service of runApp, so that down stops it.",
};

export const exported = (name: string) =>
  `ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name='${name}'], ExportSpecifier[exported.name='${name}']`;

export const SIGNED_IN =
  "Export const signedIn = { signIn, signOut }, and name this file in the launcher as signedIn. jigo runs the server.";

export const ANSWERS =
  'Export const answers = { "POST /users/:id": (request, { id }) => Response.json({ id }) }, and name this file in the launcher as answers. jigo runs the server.';

export const inScript = {
  ...inCommand,
  ...OWN_FOLDER,
  "ImportDeclaration[source.value=/^(node:)?(fs|path)$/][importKind!='type'] > ImportSpecifier[importKind!='type']":
    'Import it whole: import fs from "node:fs" and import path from "node:path".',
};

export const onlyTypeScript = {
  "(?<![^])":
    "Write this in TypeScript, in a file that ends in .ts. Bun runs it as it is, and the strictest rules do not look at JavaScript.",
};

export const noFirstLine = {
  "(?<![^])#!.*\\b(bun|node)\\b":
    "Delete the first line. Everything starts with bun run <script> or bun <file>.",
};
