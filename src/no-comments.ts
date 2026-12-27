type Comment = {
  type: string;
  value: string;
  range: [number, number];
  loc: unknown;
};
type Fixer = {
  replaceTextRange: (range: [number, number], text: string) => unknown;
};
type Context = {
  filename: string;
  sourceCode: { getAllComments: () => Comment[] };
  report: (problem: {
    loc: unknown;
    message: string;
    fix: ((fixer: Fixer) => unknown) | null;
  }) => void;
};

const GENERATED = /\.(?:d\.[cm]?ts|gen\.[cm]?[jt]sx?)$/u;
const LINE_BREAK = /[\n\r\u2028\u2029]/u;
const MAY_STEER_A_TOOL = /^!|[@<#]|\bignore\b|^\s*(?:webpack|turbopack)/u;

export const noComments = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, sourceCode, report }: Context) {
    if (GENERATED.test(filename)) {
      return {};
    }
    return {
      Program() {
        const comments = sourceCode
          .getAllComments()
          .filter(({ type }) => type !== "Shebang");
        for (const { value, range, loc } of comments) {
          report({
            loc,
            message:
              "Delete the comment, and say it with a name in the code. In a test, use the name of the test or of a step.",
            fix: MAY_STEER_A_TOOL.test(value)
              ? null
              : (fixer) =>
                  fixer.replaceTextRange(
                    range,
                    LINE_BREAK.test(value) ? "\n" : " ",
                  ),
          });
        }
      },
    };
  },
};
