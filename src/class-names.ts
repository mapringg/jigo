type Node = { range: [number, number]; value?: string; source?: Node };
type Fixer = { replaceTextRange: (range: Node["range"], text: string) => void };
type Problem = {
  node: Node;
  message: string;
  fix?: (fixer: Fixer) => void;
};
type Context = {
  filename: string;
  cwd: string;
  report: (problem: Problem) => void;
};

const CN = "#/lib/cn.ts";
const SCREENS = /^(?:apps\/[^/]+|packages\/ui)\/src\/(?!lib\/cn\.ts$)/u;

const FROM_CN = `Import { cn } from "${CN}", which knows the project's own style names. jigo fix writes that file.`;
const JOIN =
  'Join class names with cn("...", isOpen && "...", className) from #/lib/cn.ts, so a later class replaces an earlier one that clashes.';

const LIBRARY = String.raw`:matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/^(clsx|tailwind-merge|cn|classnames)(\/|$)/]:not(ImportDeclaration:has(> ImportSpecifier[imported.name='cn']))`;
const OTHER_CN = `ImportDeclaration[source.value!='${CN}']:has(> ImportSpecifier[imported.name='cn'])`;
const PLACE =
  ":matches(JSXAttribute[name.name=/[cC]lass(Name)?$/], Property[key.name=/[cC]lassName$/], CallExpression[callee.name=/^(cva|cn)$/])";
const JOINED = `${PLACE} :matches(TemplateLiteral[expressions.length>0], BinaryExpression[operator='+'], CallExpression[callee.property.name='join'][arguments.0.value=' ']):not(MemberExpression > .property):not(CallExpression:not([callee.name=/^(cva|cn)$/]) > .arguments)`;

export const classNames = {
  meta: { type: "problem", fixable: "code", schema: [] },
  create({ filename, cwd, report }: Context) {
    if (!SCREENS.test(filename.slice(cwd.length + 1))) {
      return {};
    }
    return {
      [LIBRARY]: (node: Node) => report({ node, message: FROM_CN }),
      [JOINED]: (node: Node) => report({ node, message: JOIN }),
      [`${OTHER_CN}[specifiers.length=1]`]: (node: Node) => {
        report({
          node,
          message: FROM_CN,
          fix: (fixer) =>
            fixer.replaceTextRange(node.source?.range ?? node.range, `"${CN}"`),
        });
      },
      [`${OTHER_CN}[specifiers.length>1]`]: (node: Node) =>
        report({ node, message: FROM_CN }),
    };
  },
};
