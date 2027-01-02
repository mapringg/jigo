export const noSpend = {
  "--spend\\b":
    "Delete this option. It pays for AI answers, so a person types it each time.",
};

export const lines = (...starts: string[]) =>
  Object.fromEntries(
    starts.map((start) => [
      String.raw`(?<![^])(?![^]*^[\s-]*${RegExp.escape(start)})`,
      `Add a line that starts with ${start}`,
    ]),
  );

export const WHOLE_LINE = String.raw`^\s*#(?!!)`;

export const noComment = (sign: string) => ({
  [sign]: "Delete the comments, and say it with a name in the code.",
});

const setting = (name: string) => ({
  [String.raw`(?<![^])(?![^]*^ENV .*\b${name}(?!\S))`]: `Add ${name} to a line that starts with ENV`,
});

export const inImage = {
  ...noComment(WHOLE_LINE),
  ...lines("FROM oven/bun:", "COPY bun.lock bunfig.toml package.json ./"),
  ...lines("USER bun"),
  ...setting("NODE_ENV=production"),
  ...setting("TZ=UTC"),
  "^\\s*HEALTHCHECK\\b":
    "Delete this. Kubernetes and Railway ask /health or /ready themselves.",
  "\\badd(?:user|group)\\b|^USER (?!bun$)":
    "Use the user bun, which the image already has.",
  "^COPY (?!--from)(?:\\S+ )*(?:\\.|(?:apps|packages)(?:/\\S*)?(?<!/package\\.json)) \\S+\\n[^]*\\bbun install\\b":
    "Copy only package files before bun install, and the code after it. Otherwise each change of code installs everything again.",
};

export const inWorkflow = {
  "(?<!^[\\s-]*name:.*)\\b(?:(?:run|pnpm|npm|bunx?) e2e|e2e run)\\b":
    "Run this by hand. End-to-end tests run only on a person's own machine.",
  "^[\\s-]*uses: (?!\\.|\\S+@[0-9a-f]{40}(?:\\s|$))":
    "Name the action by its full commit, with the version after it: uses: actions/checkout@<40 characters> # v7.0.1. A version can be moved to other code.",
  "^( +)runs-on:.*\\n(?!\\1timeout-minutes: \\d)":
    "Add timeout-minutes under runs-on, so a job that hangs is stopped.",
  ...noSpend,
};

export const inBunfig = {
  "^\\s*\\[+(?:lint|fmt)\\b":
    "Delete this. The rules come from jigo and are the same in every project.",
  "^\\s*(?:root|pathIgnorePatterns)\\s*=":
    "Delete this. jigo test finds every API test, and leaves out e2e/.",
};

export const inSettings = {
  '":\\s*"(?!E2E_TELEMETRY_DISABLED=1 )[^"]*\\be2e run\\b':
    "Start the command with E2E_TELEMETRY_DISABLED=1, so nothing about the run leaves this machine.",
  '\\be2e run[^"]* --(?:retries|cache)\\b':
    "Delete this option. A test that passes the second time hides a bug.",
  ...noSpend,
  '"(?:knip|eslintConfig|oxlint|prettier)":\\s*\\{|"(?:noCheck|alwaysStrict|strict\\w*|noImplicit\\w+|noUnchecked\\w+|useUnknown\\w+|exactOptional\\w+)":':
    "Delete this. The rules come from jigo and are the same in every project.",
};

export const viteSettings = (config: string) => ({
  needs: {
    [`CallExpression[callee.name='${config}']`]: `Write export default ${config}({ ... }) with ${config} from #/lib/${config.replace("Config", "-config")}.ts, and give it only what is special here. jigo fix writes that file.`,
  },
  never: {
    "ImportDeclaration[source.value=/^(nitro|@tailwindcss\\/vite|@vitejs\\/plugin-react|@rolldown\\/plugin-babel|@tanstack\\/(react-start|router-plugin))(\\/|$)/]": `Delete this. ${config} has it, in the right order.`,
  },
});
