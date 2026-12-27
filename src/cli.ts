#!/usr/bin/env bun
import { check, fix } from "./check.ts";
import { test } from "./test.ts";

const [command = "", ...args] = process.argv.slice(2);

const commands: Record<string, () => Promise<number>> = {
  check: async () => check(args[0]),
  fix,
  test: async () => test(args),
};

const run = commands[command];
if (run) process.exit(await run());
console.error(`Usage: jigo <command>
  check [base]  Lint, types, format, layout, unused code and one Bun version
  fix           Repair what can be repaired, then check
  test [files]  Run bun test with the outside network closed; --with <port> lets one local store in`);
process.exit(2);
