import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { METHODS, isRouter, typesIn } from "../../core/app-tests.mjs";
import { Scope } from "../../core/scope.mjs";
import { bare, memberName, parse, textOf, walk } from "../../core/source.mjs";

const KEBAB = "[a-z]+(?:-[a-z]+)*";
const PART = new RegExp(`^oauth-${KEBAB}$`);
const NESTING = new Set(["route", "mount", "basePath"]);
const LIBRARY_PATH = /^\/oauth2\/(?:authorize|token|register|revoke)$/;
export const OAUTH_PATH = new RegExp(
  `^/(?:\\.well-known(?:/${KEBAB})+|mcp-oauth/${KEBAB}|authorize|token|register|revoke)$`,
);

const routesOf = ({ root, base }, feature) => join(root, base, "src/features", feature, "routes.ts");

export function readAddresses(where, feature) {
  const file = routesOf(where, feature);
  if (!existsSync(file)) return { addresses: [], isFixed: false };
  const { program, broken } = parse(file, readFileSync(file, "utf8"));
  const scope = new Scope(program);
  const context = { types: typesIn(program) };
  const addresses = [];
  let isFixed = !broken;
  walk(program, (node) => {
    const callee = node.type === "CallExpression" ? bare(node.callee) : null;
    const method = memberName(callee);
    const nests = NESTING.has(method);
    if (!(nests || method === "use" || METHODS.has(method)) || !isRouter(callee.object, scope, context)) return;
    const path = textOf(node.arguments[method === "on" ? 1 : 0]);
    if (method === "use" && path === null) return;
    if (path !== null) addresses.push(path);
    isFixed &&= !nests && path !== null && (OAUTH_PATH.test(path) || (method === "use" && LIBRARY_PATH.test(path)));
  });
  return { addresses, isFixed: isFixed && addresses.length > 0 };
}

export const isOauthPart = (feature) => PART.test(feature ?? "");

export function isOauthArea(where, feature = where.feature) {
  if (feature === "oauth") return true;
  return isOauthPart(feature) && existsSync(routesOf(where, "oauth")) && readAddresses(where, feature).isFixed;
}
