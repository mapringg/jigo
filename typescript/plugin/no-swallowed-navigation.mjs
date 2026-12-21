import { isTest, locate } from "./paths.mjs";

function directive(program, value) {
  return program.body.some((node) => node.type === "ExpressionStatement" && node.directive === value);
}

function rethrows(clause, rethrow) {
  const first = clause.body.body[0];
  const call = first?.type === "ExpressionStatement" ? first.expression : null;
  return (
    call?.type === "CallExpression" &&
    call.callee.type === "Identifier" &&
    call.callee.name === rethrow &&
    clause.param?.type === "Identifier" &&
    call.arguments[0]?.type === "Identifier" &&
    call.arguments[0].name === clause.param.name
  );
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Rethrow redirect and notFound errors before handling your own, because they work by throwing and a catch swallows them.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (where?.kind !== "next" || isTest(where.name)) return {};
    let server = false;
    let rethrow = null;
    const clauses = [];
    return {
      Program(program) {
        server =
          !directive(program, "use client") &&
          (directive(program, "use server") ||
            where.local.startsWith("src/app/") ||
            /\.server\.[cm]?[jt]sx?$/.test(where.name));
      },
      ImportDeclaration(node) {
        if (node.source.value !== "next/navigation") return;
        for (const specifier of node.specifiers)
          if (specifier.type === "ImportSpecifier" && specifier.imported.name === "unstable_rethrow")
            rethrow = specifier.local.name;
      },
      CatchClause(node) {
        if (server) clauses.push(node);
      },
      "Program:exit"() {
        for (const clause of clauses)
          if (!rethrows(clause, rethrow))
            context.report({
              node: clause,
              message:
                "Start this catch with unstable_rethrow(error) from next/navigation, so redirects and notFound still reach Next.",
            });
      },
    };
  },
};
