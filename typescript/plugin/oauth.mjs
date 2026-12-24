import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { METHODS, isRouter, typesIn } from "../../core/app-tests.mjs";
import { Scope, chainRoot } from "../../core/scope.mjs";
import { bare, isInlineFunction, memberName, parse, textOf, walk } from "../../core/source.mjs";

const KEBAB = "[a-z]+(?:-[a-z]+)*";
const PART = /^oauth(?:-[a-z\d]+)+$/;
const FEATURE = /^#\/features\/([^/]+)\//;
const NESTING = new Set(["route", "mount", "basePath"]);
const LIBRARY_PATH = /^\/oauth2\/(?:authorize|token|register|revoke)$/;
export const OAUTH_PATH = new RegExp(
  `^/(?:\\.well-known(?:/${KEBAB})+|mcp-oauth/${KEBAB}|authorize|token|register|revoke)$`,
);

const inApp = ({ root, base }, file) => join(root, base, "src", file);
const routesOf = (where, feature) => inApp(where, `features/${feature}/routes.ts`);

function read(file) {
  if (!existsSync(file)) return null;
  const { program, broken } = parse(file, readFileSync(file, "utf8"));
  return broken ? null : { program, scope: new Scope(program) };
}

function routerCalls(file) {
  const code = read(file);
  if (!code) return [];
  const { program, scope } = code;
  const context = { types: typesIn(program) };
  const calls = [];
  walk(program, (node) => {
    const callee = node.type === "CallExpression" ? bare(node.callee) : null;
    const method = memberName(callee);
    if (!(NESTING.has(method) || method === "use" || METHODS.has(method))) return;
    const path = textOf(node.arguments[method === "on" ? 1 : 0]);
    const isAnswer = path?.startsWith("/") && isInlineFunction(bare(node.arguments.at(-1)));
    if (!isAnswer && !isRouter(callee.object, scope, context)) return;
    const root = chainRoot(callee.object);
    const isImported = root?.type === "Identifier" && scope.find(root)?.from !== undefined;
    if (!isImported || path?.startsWith("/")) calls.push({ method, path });
  });
  return calls;
}

function mountsOf(where, feature) {
  const code = read(inApp(where, "app.ts"));
  const found = [];
  if (!code) return found;
  walk(code.program, (node) => {
    if (node.type !== "CallExpression" || memberName(bare(node.callee)) !== "route") return;
    const mounted = bare(node.arguments[1]);
    const router = mounted?.type === "CallExpression" ? bare(mounted.callee) : mounted;
    const from = router?.type === "Identifier" ? code.scope.find(router)?.from : undefined;
    if (FEATURE.exec(from ?? "")?.[1] !== feature) return;
    found.push(/\/routes(?:\.ts)?$/.test(from) ? textOf(node.arguments[0]) : null);
  });
  return found;
}

export function addressesOf(where, feature) {
  if (mountsOf(where, feature).length !== 1) return [];
  const calls = routerCalls(routesOf(where, feature));
  if (calls.some(({ method }) => NESTING.has(method))) return [];
  return [...new Set(calls.map(({ path }) => path).filter((path) => path !== null))];
}

const isFixed = ({ method, path }) => OAUTH_PATH.test(path) || (method === "use" && LIBRARY_PATH.test(path));

export const isOauthPart = (feature) => PART.test(feature ?? "");

export function partProblem(where, feature) {
  if (!existsSync(routesOf(where, "oauth"))) return "only an area with an oauth area beside it may mount at /";
  const mounts = mountsOf(where, feature);
  if (mounts.length !== 1 || mounts[0] !== "/")
    return "mount the router from its routes.ts once, at /, when it holds fixed OAuth addresses";
  const calls = routerCalls(routesOf(where, feature));
  if (calls.length === 0) return "write its addresses on factory.createApp() in its routes.ts";
  const wrong = calls.find((call) => call.path === null || NESTING.has(call.method) || !isFixed(call));
  if (!wrong) return null;
  const { method, path } = wrong;
  if (NESTING.has(method)) return `write its addresses directly in its routes.ts, without .${method}()`;
  if (path === null) return `write the path of .${method}() in its routes.ts as plain text`;
  if (LIBRARY_PATH.test(path)) return `at /, ${path} in its routes.ts works only in .use(), not in .${method}()`;
  return `at /, its routes.ts may hold only fixed OAuth addresses, and ${path} is not one`;
}

export const isOauthArea = (where) =>
  where.feature === "oauth" || (isOauthPart(where.feature) && partProblem(where, where.feature) === null);
