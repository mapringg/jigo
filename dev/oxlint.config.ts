import shared from "../oxlint.config.ts";

export default {
  ...shared,
  jsPlugins: ["../src/shape.ts"],
  rules: {
    ...shared.rules,
    "jigo/shape": "off",
    "no-console": "off",
    "node/no-process-env": "off",
    "unicorn/no-process-exit": "off",
    "import/no-default-export": "off",
  },
  overrides: [
    ...shared.overrides,
    {
      files: [
        "**/layout.ts",
        "**/{shape,screen,api,web-data,web-pages}.test.ts",
        "**/fake.ts",
      ],
      rules: { "max-lines": "off", "vitest/no-hooks": "off" },
    },
    {
      files: ["**/{fake,class,test-dates}.ts"],
      rules: { "node/no-sync": "off" },
    },
    {
      files: ["**/testing/**", "**/tests/*.ts"],
      rules: { "node/no-sync": "off", "no-await-in-loop": "off" },
    },
    {
      files: ["**/tests/*.ts"],
      rules: {
        "no-template-curly-in-string": "off",
        "vitest/max-expects": "off",
        "unicorn/text-encoding-identifier-case": "off",
        "vitest/valid-expect": ["error", { maxArgs: 2 }],
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
  ],
};
