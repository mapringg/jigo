import { FUNCTION, honoRule } from "./hono.mjs";

const unwrap = (node) => (node?.type === "AwaitExpression" ? node.argument : node);

function onlyStatement(fn) {
  if (fn.body.type !== "BlockStatement") return fn.body;
  if (fn.body.body.length !== 1) return null;
  const [statement] = fn.body.body;
  if (statement.type === "ReturnStatement") return statement.argument;
  return statement.type === "ExpressionStatement" ? statement.expression : null;
}

function exportedFunctions(node) {
  const declaration = node.declaration;
  if (declaration?.type === "FunctionDeclaration") return [declaration];
  if (declaration?.type !== "VariableDeclaration") return [];
  return declaration.declarations.map((item) => item.init).filter((init) => FUNCTION.has(init?.type));
}

function enclosingFunction(node, countsDeclarations) {
  for (let current = node.parent; current; current = current.parent)
    if (FUNCTION.has(current.type) || (countsDeclarations && current.type === "FunctionDeclaration")) return current;
  return null;
}

export default honoRule(
  "Call db.ts from the handler unless the work needs more, because a service.ts exists only for work beyond one db.ts call.",
  ({ where, report }) => {
    const file = where.local.match(/^src\/features\/([^/]+)\/(service|routes|tools)\.ts$/);
    if (!file) return {};
    const [, feature, kind] = file;
    const dbModule = new RegExp(`^(?:\\./db|#/features/${feature}/db)(?:\\.ts)?$`);
    const dbNames = new Set();
    const counts = new Map();
    return {
      ImportDeclaration(node) {
        if (dbModule.test(node.source.value))
          for (const specifier of node.specifiers) dbNames.add(specifier.local.name);
        if (kind !== "service" && node.source.value.startsWith("#/upstreams/"))
          report(node, "Call outside services from a service.ts function and call that from the handler.");
      },
      ExportNamedDeclaration(node) {
        if (kind !== "service") return;
        for (const fn of exportedFunctions(node)) {
          const call = unwrap(onlyStatement(fn));
          if (call?.type === "CallExpression" && call.callee.type === "Identifier" && dbNames.has(call.callee.name))
            report(
              fn,
              `Call ${call.callee.name} from db.ts in the handler directly instead of passing it through service.ts.`,
            );
        }
      },
      CallExpression(node) {
        if (kind === "service" || node.callee.type !== "Identifier" || !dbNames.has(node.callee.name)) return;
        const fn = enclosingFunction(node, kind === "tools");
        const count = (counts.get(fn) ?? 0) + 1;
        counts.set(fn, count);
        if (count === 2)
          report(node, "Move steps that need more than one db.ts call into a service.ts function and call it once.");
      },
    };
  },
);
