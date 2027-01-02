#!/usr/bin/env -S bun --no-env-file
import { check, markdown } from "./commands/check.ts";
import { fix } from "./commands/fix.ts";
import { test } from "./commands/test.ts";

const USAGE = `Usage: jigo <command>
  check [base]  Lint, types, format, layout, unused code and one Bun version
  markdown      Check only README.md and the skills, also in a project without jigo
  fix           Repair what can be repaired, then check
  test [files]  Run bun test with only the settings in test-settings.json`;

const [command = "", ...args] = process.argv.slice(2);

const commands = new Map([
  ["check", async () => check(args[0])],
  ["fix", fix],
  ["markdown", markdown],
  ["test", async () => test(args)],
]);

async function usage() {
  console.error(USAGE);
  return 2;
}

process.exit(await (commands.get(command) ?? usage)());
