export default {
  categories: { correctness: "off" },
  jsPlugins: ["../../src/shape.ts"],
  rules: {
    "jigo/shape": "error",
    "jigo/comment": "error",
    "jigo/test": "error",
    "jigo/class": "error",
    "jigo/screen": "error",
  },
};
