import path from "node:path";

import { htmlReporter } from "@e2e-dev/html-reporter";
import type { E2EConfig, ServiceMap } from "e2e";

import { keepEngine } from "./engine.ts";
import type { Engine } from "./engine.ts";
import { findLauncher, launcherService } from "./launcher.ts";
import { BUN } from "./values.ts";

type Target = NonNullable<E2EConfig["targets"]>[number];
type App = NonNullable<Target["app"]>;

type Limits = Pick<E2EConfig, "assertionTimeout" | "timeout" | "workers">;

type Shared<Services extends ServiceMap> = Limits & {
  readonly engine: Engine;
  readonly services?: Services;
};

type Launched = {
  readonly up?: readonly string[];
  readonly startupTimeout?: number;
  readonly origin?: string;
  readonly home?: string;
  readonly permissions?: App["permissions"];
};

type Website = { readonly website: Readonly<Record<string, string>> };
type Installed = { readonly app: App };

export type E2EOptions<Services extends ServiceMap = ServiceMap> =
  Shared<Services> & (Installed | Launched | Website);

const program = (
  file: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
) => ({
  executable: BUN,
  args: [path.join(import.meta.dirname, "../testing", file), ...args, "{port}"],
  env: { ...env },
  inheritEnv: ["XDG_CACHE_HOME"],
});

const ANY_PORT = "http://127.0.0.1:0";

const ONLY_THIS_COMPUTER = {
  SOCKS_SERVER: "127.0.0.1:9",
  no_proxy: "localhost,127.0.0.1,[::1]",
  XDG_CURRENT_DESKTOP: "XFCE",
};

function appOf(options: Installed | Launched | Website): App {
  if ("app" in options) {
    return options.app;
  }
  if ("website" in options) {
    return {
      url: ANY_PORT,
      command: program("website.ts", [], options.website),
    };
  }
  const { origin = "signedIn", home = "/", permissions } = options;
  return {
    url: ANY_PORT,
    command: program("door.ts", [origin, home]),
    ...(permissions !== undefined && { permissions }),
  };
}

function servicesOf<Services extends ServiceMap>(
  name: string,
  options: E2EOptions<Services>,
): Services;
function servicesOf(name: string, options: E2EOptions): ServiceMap {
  const { services = {} } = options;
  if ("app" in options || "website" in options || "launcher" in services) {
    return services;
  }
  const { up = [name], startupTimeout = 600_000 } = options;
  return {
    launcher: launcherService({ up: ["up", ...up], startupTimeout }),
    ...services,
  };
}

export function e2eConfig<Services extends ServiceMap = ServiceMap>(
  options: E2EOptions<Services>,
) {
  delete process.env.REACT_SCAN;
  const { engine, assertionTimeout, timeout, workers = 1 } = options;
  Object.assign(process.env, ONLY_THIS_COMPUTER);
  keepEngine(engine);
  const name = path.basename(process.cwd());
  const project = path
    .basename(path.resolve(findLauncher(), "../.."))
    .replace(/^verify-/u, "");
  return {
    projectId: `${project}-${name}`,
    tests: ["e2e/**/*.test.ts"],
    services: servicesOf(name, options),
    targets: [{ name, engine, app: appOf(options) }],
    ...(assertionTimeout !== undefined && { assertionTimeout }),
    ...(timeout !== undefined && { timeout }),
    retries: 0,
    workers,
    cache: "off",
    video: "retain-on-failure",
    reporters: ["list", htmlReporter()],
  } satisfies E2EConfig;
}
