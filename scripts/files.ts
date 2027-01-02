import { ALL, present } from "../src/rules/helpers/git.ts";

const LAYOUT = [
  "{README.md,LICENSE,.gitignore,bun.lock,bunfig.toml,mise.toml,oxlint.config.ts}",
  "{package,tsconfig,jigo,t3}.json",
  "config/{oxlint.config.ts,knip.json,tsconfig.json}",
  "config/tsconfig.{api,web,marketing,mobile,package}.json",
  "src/{cli.ts,tsconfig.json}",
  "src/{commands,same,shared}/**",
  "src/rules/index.ts",
  "src/rules/{file,api,react,test,comment,helpers}/**",
  "tools/{values.ts,tsconfig.json}",
  "tools/{launcher,browser,fakes,evals}/**",
  "tests/tree.ts",
  "tests/{commands,rules,same,shared,launcher,browser,fakes,evals,whole,example}/**",
  "scripts/**",
  ".github/dependabot.yml",
  ".github/workflows/*.yml",
  ".claude/skills/{verify,e2e}/**",
  "{.codex,.gemini}/skills/{verify,e2e}",
  ".vscode/{settings,extensions}.json",
].map((place) => new Bun.Glob(place));
const GUIDE = /^README\.md$|^\.claude\/skills\//u;

const files = await present(...ALL);
const stray = files.filter(
  (file) =>
    !LAYOUT.some((place) => place.match(file)) ||
    (/\.(?:mdx?|markdown)$/iu.test(file) && !GUIDE.test(file)),
);
if (stray.length > 0) {
  console.error(
    `jigo has no place for these. Move or delete them, or add a place to scripts/files.ts:\n${stray.join("\n")}`,
  );
  process.exit(1);
}
