import type { Kind } from "./kind.ts";
import { MEDIA } from "./kind.ts";
import { always, noBun, noOutside, settings } from "./patterns/everywhere.ts";
import {
  ANSWERS,
  exported,
  inScript,
  noFirstLine,
  noOwnLauncher,
  noOwnProcess,
  noOwnServer,
  onlyTypeScript,
  SIGNED_IN,
} from "./patterns/scripts.ts";
import {
  inBunfig,
  inImage,
  inSettings,
  inWorkflow,
  lines,
  noSpend,
  viteSettings,
} from "./patterns/settings.ts";
import {
  answerNames,
  capitalTitle,
  everyTestRuns,
  hasGone,
  hasTest,
  inHelper,
  inScreenTest,
  screenCleanUp,
  stopsWrites,
  testHabits,
} from "./patterns/tests.ts";

const endToEnd = (
  kinds: string,
  more: Readonly<Record<string, string>>,
): Kind[] => [
  {
    is: "An end-to-end test",
    files: [`apps/{${kinds}}/e2e/{route}/{file}.test.ts`],
    byRoute: true,
    exports: [],
    needs: hasTest,
    never: {
      ...everyTestRuns,
      ...testHabits,
      ...screenCleanUp,
      ...capitalTitle,
      ...hasGone,
      ...inScreenTest,
      ...more,
      "ObjectPattern > Property[key.name='agent'], MemberExpression[property.name='agent']":
        "A saved test has no AI steps. Use screen and expect.",
    },
  },
  {
    is: "A test helper",
    files: [`apps/{${kinds}}/e2e/{route}/{file}.fixture.ts`],
    byRoute: true,
    never: {
      ...answerNames,
      ...hasGone,
      ...inHelper,
      ...inScreenTest,
      ...more,
    },
  },
];

export const rest: Kind[] = [
  {
    is: "The build settings of a web app",
    files: ["apps/{start}/vite.config.ts"],
    ...viteSettings("webConfig"),
  },
  {
    is: "The build settings of a LINE app",
    files: ["apps/{web}/vite.config.ts"],
    ...viteSettings("liffConfig"),
  },
  ...endToEnd("web,website", stopsWrites),
  ...endToEnd("mobile", {}),
  {
    is: "The end-to-end tests' settings",
    files: ["apps/{app}/e2e.config.ts"],
    needs: {
      "ExportDefaultDeclaration > CallExpression[callee.name='e2eConfig']":
        "Write export default e2eConfig({ engine: web() }), from @mapringg/jigo/e2e/config, so every test is found, runs once and never reads an old result.",
    },
    never: {
      "ImportDeclaration[source.value=/^@e2e-dev\\/web(\\/engine)?$/]":
        "Take web from @mapringg/jigo/e2e/web. Its browser never leaves this computer, and has the name of a normal Chrome.",
    },
  },
  {
    is: "A shared part of the screen",
    files: [
      "packages/ui/src/components/{name}.tsx",
      "packages/ui/src/hooks/use-{name}.ts",
      "packages/ui/src/lib/{name}.ts",
    ],
    never: {
      ...always,
      ...settings,
      ...noBun,
      ...noOutside,
      "ImportDeclaration[source.value=/^(@tanstack\\/react-(query|router|start)|expo-router)(\\/|$)/]":
        "Shared parts know no screen and no data. Pass the data in as props.",
    },
  },
  {
    is: "Shared styles, fonts and images",
    files: [
      "packages/ui/src/{theme,base}.css",
      `packages/ui/assets/**.${MEDIA}`,
    ],
  },
  {
    is: "Shared code",
    files: ["packages/shared/src/{name}.ts"],
    never: {
      ...always,
      ...settings,
      ...noBun,
      ...noOutside,
      "ImportDeclaration[source.value=/^(react|react-dom|react-native)(\\/|$)/]":
        "shared/ is plain TypeScript. Put code that uses React in packages/ui.",
    },
  },
  {
    is: "Bun's settings where API tests run",
    files: ["bunfig.toml", "apps/{api}/bunfig.toml"],
    text: {
      ...inBunfig,
      ...lines('[test]\npreload = ["@mapringg/jigo/sealed"'),
    },
  },
  { is: "Bun's settings", files: ["apps/{app}/bunfig.toml"], text: inBunfig },
  {
    is: "The workflow that checks",
    files: [".github/workflows/ci.yml"],
    text: {
      ...inWorkflow,
      ...lines(
        "pull_request:",
        "uses: mapringg/jigo/.github/workflows/check.yml@",
      ),
    },
  },
  {
    is: "The workflow that looks for known faults",
    files: [".github/workflows/audit.yml"],
    text: {
      ...inWorkflow,
      ...lines(
        'cron: "0 1 * * 1"',
        "workflow_dispatch:",
        "uses: mapringg/jigo/.github/workflows/audit.yml@",
      ),
    },
  },
  {
    is: "A workflow that deploys",
    files: [".github/workflows/{deploy,deploy-prod}.yml"],
    text: inWorkflow,
  },
  {
    is: "The list of updates",
    files: [".github/dependabot.yml"],
    text: lines("package-ecosystem: bun", "package-ecosystem: github-actions"),
  },
  { is: "The tests' settings", files: ["test-settings.json"] },
  {
    is: "The project's package file",
    files: ["package.json"],
    beside: [
      "bunfig.toml",
      "test-settings.json",
      ".github/dependabot.yml",
      ".github/workflows/ci.yml",
      ".github/workflows/audit.yml",
    ],
    text: inSettings,
  },
  {
    is: "A package's settings",
    files: ["packages/{ui,shared}/{package,tsconfig}.json"],
    text: {
      ...inSettings,
      '"(?!@repo/(?:ui|shared)")[^"]+":\\s*"workspace:':
        "Delete this. A package may use only @repo/ui and @repo/shared, never an app. Pass the data in.",
    },
  },
  {
    is: "The list of tools",
    files: ["mise.toml"],
    text: {
      '^\\s*"?(?:node|pnpm)"?\\s*=':
        "Delete this. Everything runs on Bun; only a mobile app needs Node, in its own mise.toml.",
    },
  },
  {
    is: "The lockfile",
    files: ["bun.lock"],
    text: {
      '^\\s*"[^"]+": \\["[^"]+@(?:https?:|git|ssh:|file:)':
        "Install this package from the npm registry. Nobody checks a package from a web address, and it can change.",
    },
  },
  {
    is: "An API's package file",
    files: ["apps/{api}/package.json"],
    beside: ["src/app.ts"],
    text: inSettings,
  },
  {
    is: "An app's image",
    files: ["apps/{app}/Dockerfile"],
    beside: ["../../.dockerignore"],
    text: inImage,
  },
  {
    is: "What may enter an image",
    files: [".dockerignore"],
    text: {
      "(?<![^])(?!\\*\\n)":
        "Start with a line that is only *, and name what may enter with !. A new secret or file then stays out by itself.",
      ...lines("**/.*"),
    },
  },
  {
    is: "A script",
    files: ["scripts/**.{js,mjs,cjs,mts,cts}", "scripts/**.d.ts"],
    text: onlyTypeScript,
  },
  {
    is: "A script",
    files: ["scripts/**.ts"],
    never: inScript,
    text: { ...inSettings, ...noFirstLine },
  },
  {
    is: "Settings",
    text: inSettings,
    files: [
      "apps/{app}/{file}.config.{ts,js,mjs}",
      "apps/{web,mobile,website}/package.json",
      "apps/{app}/{app,tsconfig,tsr.config}.json",
      "apps/{app}/{index.html,wrangler.jsonc,.env.example,.dev.vars.example,.gitignore}",
      "apps/{app}/public/**",
      "apps/{app}/assets/**",
      "{scripts,infra}/**",
      ".github/*",
      "{tsconfig,knip,.mcp,t3}.json",
      ".gitleaks.toml",
      "apps/{mobile}/mise.toml",
      "{.gitignore,.gitattributes,compose.yaml,LICENSE,.env.example}",
      "{.vscode,.claude,.codex}/{settings,extensions,hooks,config}.{json,toml}",
    ],
  },
  {
    is: "A database change",
    files: ["apps/{api}/migrations/**"],
    onlyNew: true,
    text: {
      "\\bdrop\\s+table\\b|\\balter\\s+table\\b[^;]*\\b(?:drop(?!\\s+(?:not|default|expression|identity)\\b)|rename)\\b|__new_":
        "Add a column or table and stop using the old one. The old version still runs while this change is applied.",
    },
  },
  {
    is: "The launcher",
    files: [".claude/skills/verify-{project}/scripts/app.ts"],
    never: {
      ...inScript,
      ...noOwnLauncher,
      ...noOwnProcess,
      ...noOwnServer(
        "Name this server as a service of runApp. A fake outside service is { answers: file }.",
      ),
    },
    needs: {
      "CallExpression[callee.name='runApp'], CallExpression[callee.property.name='runApp'], ImportSpecifier[imported.name='runApp'][local.name!='runApp']":
        "Start the apps with await runApp({ ... }) from @mapringg/jigo/e2e/app. It keeps every run on its own ports and stops only what it started.",
    },
    text: { ...noSpend, ...noFirstLine },
  },
  {
    is: "The sign-in of the launcher",
    files: [".claude/skills/verify-{project}/scripts/proxy.ts"],
    exports: ["signedIn"],
    never: {
      ...inScript,
      ...noOwnProcess,
      ...noOwnServer(SIGNED_IN),
    },
    needs: { [exported("signedIn")]: SIGNED_IN },
    text: { ...noSpend, ...noFirstLine },
  },
  {
    is: "A fake of an outside service",
    files: [".claude/skills/verify-{project}/scripts/services/{name}.ts"],
    never: {
      ...inScript,
      ...noOwnProcess,
      ...noOwnServer(ANSWERS),
    },
    needs: { [exported("answers")]: ANSWERS },
    text: { ...noSpend, ...noFirstLine },
    beside: ["../../../../../apps/{api}/src/repositories/{name}.ts"],
  },
  { is: "A link to a skill", files: ["{.codex,.gemini}/skills/{name}"] },
  {
    is: "A script of a skill",
    files: [
      "{.claude,.codex,.gemini}/skills/{skill}/scripts/**.{js,mjs,cjs,mts,cts}",
      ".claude/skills/verify-{project}/scripts/**.{js,mjs,cjs,mts,cts}",
    ],
    text: onlyTypeScript,
  },
  {
    is: "A script of a skill",
    files: ["{.claude,.codex,.gemini}/skills/{skill}/scripts/**"],
    text: { ...noSpend, ...noFirstLine },
  },
  { is: "A skill", files: ["{.claude,.codex,.gemini}/skills/{skill}/**"] },
];
