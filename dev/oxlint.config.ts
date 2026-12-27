import shared from "../oxlint.config.ts";

/** The rules for jigo's own code, which is a tool and has no app layout. */
export default {
  ...shared,
  jsPlugins: ["../src/shape.ts"],
  rules: {
    ...shared.rules,
    "jigo/shape": "off",
    "no-console": "off",
    "node/no-process-env": "off",
    "unicorn/no-process-exit": "off",
    // The linter reads its settings and rules from default exports.
    "import/no-default-export": "off",
  },
  overrides: [
    ...shared.overrides,
    // The layout is one list, and so are its tests, which clean up one shared folder.
    {
      files: ["**/layout.ts", "**/shape.test.ts"],
      rules: { "max-lines": "off", "vitest/no-hooks": "off" },
    },
  ],
};
