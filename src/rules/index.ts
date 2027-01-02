import { api } from "./api/index.ts";
import { comment } from "./comment/index.ts";
import { fileRule } from "./file/index.ts";
import { classRule } from "./react/class-names.ts";
import { screen } from "./react/index.ts";
import { testHabits } from "./test/index.ts";

const plugin = {
  meta: { name: "jigo" },
  rules: {
    shape: fileRule,
    comment,
    api,
    test: testHabits,
    class: classRule,
    screen,
  },
};

export default plugin;
