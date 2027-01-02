import { api } from "./api/index.ts";
import { comment } from "./comment/index.ts";
import { fileRule } from "./file/index.ts";
import { react } from "./react/index.ts";
import { testHabits } from "./test/index.ts";

const plugin = {
  meta: { name: "jigo" },
  rules: {
    file: fileRule,
    comment,
    api,
    test: testHabits,
    react,
  },
};

export default plugin;
