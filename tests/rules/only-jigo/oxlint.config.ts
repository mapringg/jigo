export default {
  categories: { correctness: "off" },
  jsPlugins: ["../../../src/rules/index.ts"],
  rules: {
    "jigo/file": "error",
    "jigo/comment": "error",
    "jigo/api": "error",
    "jigo/test": "error",
    "jigo/react": "error",
  },
};
