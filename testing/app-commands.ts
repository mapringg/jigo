import { parseArgs } from "node:util";

import { said } from "./app-answers.ts";
import type {
  Commands,
  CommandSettings,
  Options,
  Report,
} from "./app-types.ts";

const COMMANDS = ["up", "status", "doctor", "down"] as const;

function usage(options: Options, apps: readonly string[]) {
  const flags = Object.entries(options).map(
    ([name, { type }]) => ` [--${name}${type === "string" ? "=<value>" : ""}]`,
  );
  const names = apps.length > 0 ? [` [${apps.join("|")} ...]`] : [];
  return `Usage: bun run app <up${[...names, ...flags].join("")} | status | doctor | down>`;
}

function parse(
  args: readonly string[],
  options: Options,
  apps: readonly string[],
) {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      options,
      allowPositionals: true,
    });
    const [name, ...asked] = positionals;
    const command = COMMANDS.find((known) => known === name);
    const isPlain = asked.length === 0 && Object.keys(values).length === 0;
    if (
      command !== undefined &&
      (isPlain || command === "up") &&
      asked.every((app) => apps.includes(app))
    ) {
      const given = Object.entries(values).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, value] as const],
      );
      return { command, asked, options: Object.fromEntries(given) };
    }
  } catch {
    throw new Error(usage(options, apps));
  }
  throw new Error(usage(options, apps));
}

function print({
  ok,
  status,
  origins = {},
  artifactDir = null,
  ...more
}: Report) {
  console.log(
    JSON.stringify({ ok, status, origins, artifactDir, ...more }, null, 2),
  );
}

export async function runCommands(
  commands: Commands,
  {
    options = {},
    apps = [],
    args = process.argv.slice(2),
  }: CommandSettings = {},
) {
  try {
    const { command, ...asked } = parse(args, options, apps);
    const report = await commands[command](asked);
    print(report);
    process.exitCode =
      report.ok || (command === "status" && report.status === "down") ? 0 : 1;
  } catch (error) {
    print({ ok: false, status: "failed", error: said(error) });
    process.exitCode = 1;
  }
}
