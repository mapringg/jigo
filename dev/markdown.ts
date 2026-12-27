import { $ } from "bun";

const ALLOWED = /^(?:README|AGENTS)\.md$|^\.claude\/skills\//u;

const files =
  await $`git ls-files -z --cached --others --exclude-standard`.text();
const extra = files
  .split("\0")
  .filter((file) => /\.(?:mdx?|markdown)$/iu.test(file) && !ALLOWED.test(file));
if (extra.length > 0) {
  console.error(
    `Delete these. jigo's guides are README.md, AGENTS.md and the skills:\n${extra.join("\n")}`,
  );
  process.exit(1);
}
