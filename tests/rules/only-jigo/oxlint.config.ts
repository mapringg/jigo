export default {
  categories: { correctness: "off" },
  jsPlugins: ["../../../src/rules/index.ts"],
  rules: {
    "jigo/shape": "error",
    "jigo/comment": "error",
    "jigo/api": "error",
    "jigo/test": "error",
    "jigo/class": "error",
    "jigo/screen": "error",
  },
};
