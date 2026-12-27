import { layoutProblems } from "../src/check.ts";

const problems = await layoutProblems();
const markdown = problems.filter((problem) => /^\S+\.md:/u.test(problem));
console.error(markdown.join("\n"));
process.exit(markdown.length === 0 ? 0 : 1);
