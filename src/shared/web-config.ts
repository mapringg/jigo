import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { NitroPluginConfig } from "nitro/vite";
import type { Plugin, PluginOption, UserConfig } from "vite";

import { SAFE_HEADERS } from "#/lib/safe-headers.ts";
import { portFrom } from "#/lib/web-port.ts";

type StartOptions = NonNullable<Parameters<typeof tanstackStart>[0]>;

type Options = Omit<UserConfig, "base"> &
  Pick<StartOptions, "serverFns"> &
  Pick<NitroPluginConfig, "routeRules">;

const LONGEST_SILENCE_SECONDS = 255;
const SERVER_OPTIONS = `
  import { portFrom } from "#/lib/web-port.ts";
  export default {
    port: portFrom(process.env.PORT),
    bun: { idleTimeout: ${LONGEST_SILENCE_SECONDS} },
  };`;
const CHECK_SETTINGS = `
  const files = import.meta.glob("/src/lib/env.ts", { eager: true });
  export default () => {
    if (import.meta.prerender) {
      return;
    }
    for (const { getEnv } of Object.values(files)) {
      getEnv?.();
    }
  };`;
const FILES = "/assets";
const FILES_RULE = `${FILES}/**`;
const UNLESS_SERVED = "no-store, unless-served";
const NOT_A_FILE = `
  export default ({ context }) => {
    context.isNotFile = true;
  };`;
const ANSWER_HEADERS = `
  const safe = Object.entries(${JSON.stringify(SAFE_HEADERS)});
  export default ({ hooks }) => {
    hooks.hook("response", ({ headers, ok, status }, { context, url }) => {
      for (const [name, value] of safe) {
        if (!headers.has(name)) {
          headers.set(name, value);
        }
      }
      if (/^text\\/html/i.test(headers.get("content-type") ?? "")) {
        const isExact = /no-transform/i.test(headers.get("cache-control") ?? "");
        headers.set("cache-control", "private, no-store" + (isExact ? ", no-transform" : ""));
        return;
      }
      const isFile = !context.isNotFile && (ok || status === 304);
      const rule = headers.get("cache-control");
      if (!isFile && rule === null) {
        headers.set("cache-control", "private, no-store");
      }
      const hasOwnRule = rule !== "${UNLESS_SERVED}";
      if (isFile && !hasOwnRule && url.pathname.startsWith("${FILES}/")) {
        headers.set("cache-control", "public, max-age=31536000, immutable");
      }
    });
  };`;

const CLIENT_ENTRY = /\/(?:src|default-entry)\/client\.tsx$/u;

const reactScan: Plugin = {
  name: "react-scan",
  apply: "serve",
  enforce: "pre",
  applyToEnvironment: ({ name }) => name === "client",
  transform: (code, id) =>
    CLIENT_ENTRY.test(id)
      ? `import "/src/lib/react-scan.ts";\n${code}`
      : undefined,
};

function keepsFiles(routeRules: NonNullable<Options["routeRules"]>) {
  const rule = routeRules[FILES_RULE];
  const headers = { "cache-control": UNLESS_SERVED, ...rule?.headers };
  return {
    handlers: [{ route: "/**", middleware: true, handler: "#not-a-file" }],
    routeRules: { ...routeRules, [FILES_RULE]: { ...rule, headers } },
  };
}

const given = new Set<string>();
const noteSettings: Plugin = {
  name: "note-settings",
  config: () => {
    for (const name of Object.keys(process.env)) {
      given.add(name);
    }
  },
};
const onlyNotedSettings: Plugin = {
  name: "only-noted-settings",
  config: () => {
    for (const name of Object.keys(process.env)) {
      if (!given.has(name)) {
        Reflect.deleteProperty(process.env, name);
      }
    }
  },
};
const readsEnvFiles = (plugin: PluginOption) =>
  plugin instanceof Object &&
  "name" in plugin &&
  plugin.name === "tanstack-start-core:load-env";

export function webConfig({
  plugins = [],
  routeRules = {},
  serverFns = {},
  server = {},
  ...own
}: Options = {}): UserConfig {
  const isMadeUp = process.env.JIGO_RUN === "1";
  return {
    ...own,
    ...(isMadeUp && { envDir: false }),
    server: {
      port: portFrom(process.env.PORT),
      strictPort: true,
      ...server,
    },
    plugins: [
      process.env.REACT_SCAN === "1" && reactScan,
      ...plugins,
      tailwindcss(),
      tanstackStart({
        router: { generatedRouteTree: "route-tree.gen.ts" },
        serverFns,
      })
        .flat()
        .filter((plugin) => !(isMadeUp && readsEnvFiles(plugin))),
      isMadeUp && noteSettings,
      nitro({
        preset: "bun",
        serverEntry: "#server-options",
        virtual: {
          "#server-options": SERVER_OPTIONS,
          "#check-settings": CHECK_SETTINGS,
          "#not-a-file": NOT_A_FILE,
          "#answer-headers": ANSWER_HEADERS,
        },
        compressPublicAssets: { gzip: true, brotli: true },
        plugins: ["#check-settings", "#answer-headers"],
        ...keepsFiles(routeRules),
      }),
      isMadeUp && onlyNotedSettings,
      react(),
      babel({ presets: [reactCompilerPreset()] }),
    ],
  };
}
