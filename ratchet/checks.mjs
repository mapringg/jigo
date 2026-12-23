export const CHECKS = [
  {
    id: "no-oversized-agent-docs",
    kind: "artifact",
    match: {
      paths: ["**/AGENTS.md", "**/CLAUDE.md", "**/skills/**/*.md"],
      command: {
        tool: 'j=${JIGO_BIN:-node_modules/.bin/jigo}; [ -x "$j" ] || j=bin/jigo; "$j"',
        args: ["budget"],
        parse: "exit-code",
      },
    },
    message:
      "Run pnpm exec jigo budget and cut what lint, tests or Ratchet already enforce, because oversized agent docs crowd out the task.",
    examples: {
      invalid: [],
      valid: [],
    },
  },
  {
    id: "no-untested-navigation",
    kind: "freshness",
    match: {
      changed: [
        "apps/web/src/**",
        "apps/web/app/**",
        "apps/web/public/**",
        "apps/web/*.{json,mts,mjs,ts,js,cjs}",
        "apps/api/package.json",
        "apps/api/src/**",
        "packages/shared/**",
        "packages/*/src/**",
        "src/**",
        "app/**",
        "public/**",
        "next.config.*",
      ],
      commands: ["pnpm test:navigation"],
      accept_scoped: false,
      capture_exit: true,
    },
    message: "Run pnpm test:navigation from the repo root, because PR CI does not run the navigation tests.",
    examples: {
      invalid: [
        [
          {
            edit: "apps/web/src/app/page.tsx",
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "src/app/page.tsx",
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "apps/api/src/routes.ts",
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "packages/shared/src/types.ts",
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "apps/web/src/app/page.tsx",
          },
          {
            run: "pnpm test:navigation",
            exit: 1,
          },
          {
            stop: {},
          },
        ],
        [
          {
            run: "pnpm test:navigation",
            exit: 0,
          },
          {
            edit: "apps/web/src/app/page.tsx",
          },
          {
            stop: {},
          },
        ],
      ],
      valid: [
        [
          {
            edit: "apps/web/src/app/page.tsx",
          },
          {
            run: "pnpm test:navigation",
            exit: 0,
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "src/app/page.tsx",
          },
          {
            run: "pnpm test:navigation",
            exit: 0,
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "README.md",
          },
          {
            stop: {},
          },
        ],
      ],
    },
  },
  {
    id: "no-stale-api-types",
    kind: "freshness",
    match: {
      changed: ["apps/api/src/{app.ts,**/routes.ts}"],
      commands: ["pnpm --filter api build"],
      capture_exit: true,
    },
    message: "Run pnpm --filter api build, because the clients read route types from the API's build output.",
    examples: {
      invalid: [
        [
          {
            edit: "apps/api/src/features/notes/routes.ts",
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "apps/api/src/app.ts",
          },
          {
            stop: {},
          },
        ],
      ],
      valid: [
        [
          {
            edit: "apps/api/src/features/notes/routes.ts",
          },
          {
            run: "pnpm --filter api build",
            exit: 0,
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "apps/api/src/lib/format.ts",
          },
          {
            stop: {},
          },
        ],
      ],
    },
  },
  {
    id: "no-unverified-ui",
    kind: "freshness",
    match: {
      changed: ["**/*.{tsx,jsx,css,scss,astro,vue,svelte,html}", "**/public/**"],
      commands: [".claude/skills/verify-app/scripts/app.mjs", "node .claude/skills/verify-app/scripts/app.mjs"],
      accept_scoped: true,
      capture_exit: true,
    },
    message:
      "Drive the change with the verify-app skill's scripts and put the evidence in the PR, because lint and tests cannot see the UI.",
    examples: {
      invalid: [
        [
          {
            edit: "apps/web/src/features/summary/summary-report.tsx",
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "apps/web/public/logo.svg",
          },
          {
            stop: {},
          },
        ],
        [
          {
            run: ".claude/skills/verify-app/scripts/app.mjs up",
            exit: 0,
          },
          {
            edit: "apps/web/src/a.tsx",
          },
          {
            stop: {},
          },
        ],
      ],
      valid: [
        [
          {
            edit: "apps/web/src/app/layout.tsx",
          },
          {
            run: ".claude/skills/verify-app/scripts/app.mjs up",
            exit: 0,
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "src/styles.css",
          },
          {
            run: "node .claude/skills/verify-app/scripts/app.mjs up",
            exit: 0,
          },
          {
            stop: {},
          },
        ],
        [
          {
            edit: "apps/api/src/app.ts",
          },
          {
            stop: {},
          },
        ],
      ],
    },
  },
  {
    id: "no-unproven-parity",
    kind: "freshness",
    match: {
      changed: [".claude/skills/parity-*/parity.json"],
      commands: [".claude/skills/parity-app/scripts/parity.mjs", "node .claude/skills/parity-app/scripts/parity.mjs"],
      accept_scoped: true,
      capture_exit: true,
    },
    message:
      "Run `node .claude/skills/parity-app/scripts/parity.mjs` after changing the parity list, because only a comparison with the old app proves an entry.",
    examples: {
      invalid: [
        [{ edit: ".claude/skills/parity-app/parity.json" }, { stop: {} }],
        [
          { run: "node .claude/skills/parity-app/scripts/parity.mjs", exit: 0 },
          { edit: ".claude/skills/parity-app/parity.json" },
          { stop: {} },
        ],
      ],
      valid: [
        [
          { edit: ".claude/skills/parity-app/parity.json" },
          { run: "node .claude/skills/parity-app/scripts/parity.mjs orders", exit: 0 },
          { stop: {} },
        ],
        [{ edit: ".claude/skills/parity-app/references/notes.md" }, { stop: {} }],
      ],
    },
  },
  {
    id: "no-destructive-migrations",
    kind: "artifact",
    match: {
      paths: ["drizzle/*.sql"],
      line: "(?i)\\bdrop\\s+table\\b|\\balter\\s+table\\s+\\S+\\s+(?:drop|rename)\\b|__new_",
    },
    message:
      "Add a column or table and stop using the old one, because the old Worker still serves after the migration runs.",
    examples: {
      invalid: [
        "ALTER TABLE `patients` DROP COLUMN `full_name`;--> statement-breakpoint",
        "ALTER TABLE `patients` RENAME COLUMN `full_name_from_opd` TO `full_name`;",
        "CREATE TABLE `__new_visits` (",
        "DROP TABLE `visits`;--> statement-breakpoint",
        "ALTER TABLE patients DROP phone;",
        "ALTER TABLE patients RENAME full_name TO name;",
        "ALTER TABLE `visits` RENAME TO `old_visits`;",
      ],
      valid: [
        "ALTER TABLE `patients` ADD `care_note` text;--> statement-breakpoint",
        "CREATE TRIGGER `visits_version` AFTER UPDATE ON `visits`",
      ],
    },
  },
  {
    id: "no-uncataloged-versions",
    kind: "artifact",
    match: {
      paths: ["apps/*/package.json", "packages/*/package.json"],
      line: '^\\s*"(?:[^"$bdefhlnpruvy][^"]*|\\$(?:[^"s][^"]*|s(?:[^"c][^"]*|c(?:[^"h][^"]*|h(?:[^"e][^"]*|e(?:[^"m][^"]*|m(?:[^"a][^"]*|a(?:[^"][^"]*))?)?)?)?)?)?|b(?:[^"u][^"]*|u(?:[^"gn][^"]*|g(?:[^"s][^"]*|s(?:[^"][^"]*))?|n(?:[^"][^"]*))?)?|d(?:[^"e][^"]*|e(?:[^"ns][^"]*|n(?:[^"o][^"]*|o(?:[^"][^"]*))?|s(?:[^"c][^"]*|c(?:[^"r][^"]*|r(?:[^"i][^"]*|i(?:[^"p][^"]*|p(?:[^"t][^"]*|t(?:[^"i][^"]*|i(?:[^"o][^"]*|o(?:[^"n][^"]*|n(?:[^"][^"]*))?)?)?)?)?)?)?)?)?)?|e(?:[^"m][^"]*|m(?:[^"a][^"]*|a(?:[^"i][^"]*|i(?:[^"l][^"]*|l(?:[^"][^"]*))?)?)?)?|f(?:[^"u][^"]*|u(?:[^"n][^"]*|n(?:[^"d][^"]*|d(?:[^"i][^"]*|i(?:[^"n][^"]*|n(?:[^"g][^"]*|g(?:[^"][^"]*))?)?)?)?)?)?|h(?:[^"o][^"]*|o(?:[^"m][^"]*|m(?:[^"e][^"]*|e(?:[^"p][^"]*|p(?:[^"a][^"]*|a(?:[^"g][^"]*|g(?:[^"e][^"]*|e(?:[^"][^"]*))?)?)?)?)?)?)?|l(?:[^"i][^"]*|i(?:[^"c][^"]*|c(?:[^"e][^"]*|e(?:[^"n][^"]*|n(?:[^"s][^"]*|s(?:[^"e][^"]*|e(?:[^"][^"]*))?)?)?)?)?)?|n(?:[^"aop][^"]*|a(?:[^"m][^"]*|m(?:[^"e][^"]*|e(?:[^"][^"]*))?)?|o(?:[^"d][^"]*|d(?:[^"e][^"]*|e(?:[^"][^"]*))?)?|p(?:[^"m][^"]*|m(?:[^"][^"]*))?)?|p(?:[^"n][^"]*|n(?:[^"p][^"]*|p(?:[^"m][^"]*|m(?:[^"][^"]*))?)?)?|r(?:[^"e][^"]*|e(?:[^"p][^"]*|p(?:[^"o][^"]*|o(?:[^"s][^"]*|s(?:[^"i][^"]*|i(?:[^"t][^"]*|t(?:[^"o][^"]*|o(?:[^"r][^"]*|r(?:[^"y][^"]*|y(?:[^"][^"]*))?)?)?)?)?)?)?)?)?|u(?:[^"r][^"]*|r(?:[^"l][^"]*|l(?:[^"][^"]*))?)?|v(?:[^"e][^"]*|e(?:[^"r][^"]*|r(?:[^"s][^"]*|s(?:[^"i][^"]*|i(?:[^"o][^"]*|o(?:[^"n][^"]*|n(?:[^"][^"]*))?)?)?)?)?)?|y(?:[^"a][^"]*|a(?:[^"r][^"]*|r(?:[^"n][^"]*|n(?:[^"][^"]*))?)?)?)?":\\s*"(?:[~^<>=\\s]*\\d|latest|\\*|npm:|github:|https?:|git\\+)',
    },
    message:
      'Add the version to the pnpm catalog and use "catalog:", because one catalog keeps every workspace on the same version.',
    examples: {
      invalid: [
        '    "react": "19.3.0",',
        '    "@line/liff": "^2.32.0",',
        '    "vercel": "latest",',
        '    "node-fetch": "3.3.2",',
        '    "vite": ">= 5",',
      ],
      valid: [
        '    "react": "catalog:",',
        '    "@repo/i18n": "workspace:*",',
        '  "version": "1.0.0",',
        '    "node": ">=26"',
        '  "homepage": "https://example.com",',
        '  "repository": "github:acme/app",',
        '  "name": "3d-viewer",',
      ],
    },
  },
  {
    id: "no-inline-deploy-jobs",
    kind: "artifact",
    match: {
      paths: [".github/workflows/deploy-*.yml"],
      line: "^\\s*(?:runs-on|steps):",
    },
    message:
      "Call ./.github/workflows/deploy.yml with the environment, because one reusable workflow deploys every environment the same way.",
    examples: {
      invalid: ["    runs-on: ubuntu-latest", "    steps:"],
      valid: ["    uses: ./.github/workflows/deploy.yml", "      environment: staging"],
    },
  },
  {
    id: "no-hosted-runners",
    kind: "artifact",
    match: {
      paths: [".github/workflows/*.yml", ".github/workflows/*.yaml"],
      line: "^\\s*runs-on:\\s*\\[?\\s*[\"']?(?:ubuntu|macos|windows)-",
    },
    message: "Use runs-on: office, because hosted runners cannot reach the project infrastructure.",
    examples: {
      invalid: ["    runs-on: ubuntu-latest", "    runs-on: [ubuntu-24.04]", "    runs-on: macos-15"],
      valid: ["    runs-on: office"],
    },
  },
];
