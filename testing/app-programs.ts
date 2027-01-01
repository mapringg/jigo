import { statSync } from "node:fs";
import path from "node:path";

import { partsOf } from "./app-copies.ts";
import type { Service, Words } from "./app-types.ts";
import { BUN } from "./values.ts";

export type Program = Omit<Service, "command" | "env"> & {
  readonly command: Words;
  readonly build?: Words | undefined;
  readonly env: NonNullable<Service["env"]>;
};

export const OWN_SESSION = "/__proxy/sign-in";
const SERVE = path.join(import.meta.dirname, "../testing/serve.ts");

const jigoServes = (kind: string, file: string) => [
  BUN,
  "--no-env-file",
  SERVE,
  kind,
  file,
];

export function programOf(
  service: Service,
  {
    name,
    port,
    isDev,
  }: { name: string; port: number | undefined; isDev: boolean },
): Program {
  const isServed =
    service.answers !== undefined || service.signedIn !== undefined;
  if (isServed && port === undefined) {
    throw new Error(`Give ${name} a port in ports.`);
  }
  if (service.answers !== undefined) {
    return {
      health: "/__fake/health",
      ...service,
      command: jigoServes("fake", service.answers),
      env: { ...service.env, PORT: port ?? "" },
    };
  }
  if (service.signedIn !== undefined) {
    return {
      health: "/__proxy/health",
      ...service,
      command: jigoServes("signed-in", service.signedIn),
      env: { ...service.env, PORT: port ?? "", TARGET: service.target },
    };
  }
  const { build, dev, command, env = {}, ...rest } = service;
  return isDev && dev !== undefined
    ? { ...rest, env, command: dev }
    : { ...rest, env, command, build };
}

const isFolder = (name: string) =>
  statSync(name, { throwIfNoEntry: false })?.isDirectory() === true;

export function folderOf(root: string, name: string, cwd: string | undefined) {
  if (cwd === undefined) {
    const own = path.join(root, "apps", partsOf(name).base);
    return isFolder(own) ? own : root;
  }
  const folder = path.join(root, cwd);
  if (!isFolder(folder)) {
    throw new Error(`${name} did not start: there is no folder ${cwd}.`);
  }
  return folder;
}

export function hintsFor(
  started: readonly {
    readonly name: string;
    readonly service: Program;
    readonly address: string;
  }[],
  isDev: boolean,
) {
  const built = started.filter(({ service }) => service.build !== undefined);
  const follow = isDev ? "" : " Or use up --dev, which follows edits.";
  return [
    ...started
      .filter(({ service }) => service.signedIn !== undefined)
      .map(
        ({ name, address }) =>
          `${name} stays signed in. For a session that you may end, open ${address}${OWN_SESSION}.`,
      ),
    ...(built.length > 0
      ? [
          `This is a build of ${built.map(({ name }) => name).join(", ")}. After an edit, run down, then up.${follow}`,
        ]
      : []),
  ];
}
