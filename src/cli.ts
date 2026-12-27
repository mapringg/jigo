#!/usr/bin/env bun
import { check, fix } from "./check.ts";
import { test } from "./test.ts";

const USAGE = `Usage: jigo <command>
  check [base]  Lint, types, format, layout, unused code and one Bun version
  fix           Repair what can be repaired, then check
  test [files]  Run bun test with the outside network closed; --with <port> lets one local store in`;

const [command = "", ...args] = process.argv.slice(2);

const commands = new Map([
  ["check", async () => check(args[0])],
  ["fix", fix],
  ["test", async () => test(args)],
]);

async function usage() {
  console.error(USAGE);
  return 2;
}

process.exit(await (commands.get(command) ?? usage)());
