export default {
  categories: { correctness: "off" },
  jsPlugins: ["../../src/shape.ts"],
  rules: {
    "jigo/shape": "error",
    "jigo/no-comments": "error",
    "jigo/test-habits": "error",
  },
};
