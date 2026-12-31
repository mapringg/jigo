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
    { files: ["**/{fake,class}.ts"], rules: { "node/no-sync": "off" } },
    {
      files: ["**/testing/**"],
      rules: { "node/no-sync": "off", "no-await-in-loop": "off" },
    },
  ],
};
