export default {
  categories: { correctness: "off" },
  jsPlugins: ["../../src/shape.ts"],
  rules: {
    "jigo/shape": "error",
    "jigo/comment": "error",
    "jigo/api": "error",
    "jigo/import": "error",
  },
};
