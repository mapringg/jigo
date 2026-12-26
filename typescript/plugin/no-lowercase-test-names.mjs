import { isTest, locate, rootName } from "./paths.mjs";

const BLOCK = /^(?:test|it|describe|suite|\w+Test)$/;
const E2E = /(?:^|\/)e2e\//;
const LOWERCASE = /^\p{Ll}/u;

function namesTest(callee) {
  if (callee.type === "MemberExpression" && callee.property.name === "step") return false;
  return BLOCK.test(rootName(callee) ?? "");
}

function firstText(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  return node?.type === "TemplateLiteral" ? node.quasis[0].value.raw : "";
}

export default {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description:
        "Start every end-to-end test name with a capital letter, because the report lists the names together as sentences.",
    },
  },
  create(context) {
    const file = locate(context.filename);
    if (!file || !isTest(file.name) || !E2E.test(file.rel)) return {};
    return {
      CallExpression(node) {
        const [title] = node.arguments;
        const text = firstText(title);
        if (!LOWERCASE.test(text) || !namesTest(node.callee)) return;
        const start = title.range[0] + 1;
        const [letter] = text;
        context.report({
          node: title,
          message: "Start this name with a capital letter.",
          fix: (fixer) => fixer.replaceTextRange([start, start + letter.length], letter.toUpperCase()),
        });
      },
    };
  },
};
