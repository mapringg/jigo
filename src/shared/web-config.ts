import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { NitroPluginConfig } from "nitro/vite";
import type { Plugin, UserConfig } from "vite";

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
const FILES = "/assets";
const FILES_RULE = `${FILES}/**`;
const NEVER_KEPT = { "cache-control": "no-store" };
const NOT_A_FILE = `
  export default ({ context }) => {
    context.isNotFile = true;
  };`;
const KEEP_FILES = `
  export default ({ hooks }) => {
    hooks.hook("response", ({ headers, ok, status }, { context, url }) => {
      const isFile = !context.isNotFile && (ok || status === 304);
      if (isFile && url.pathname.startsWith("${FILES}/")) {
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
  const own = Object.entries(rule?.headers ?? {});
  if (own.some(([name]) => name.toLowerCase() === "cache-control")) {
    return { routeRules };
  }
  const headers = { ...Object.fromEntries(own), ...NEVER_KEPT };
  return {
    handlers: [{ route: "/**", middleware: true, handler: "#not-a-file" }],
    plugins: ["#keep-files"],
    routeRules: { ...routeRules, [FILES_RULE]: { ...rule, headers } },
  };
}

export function webConfig({
  plugins = [],
  routeRules = {},
  serverFns = {},
  server = {},
  ...own
}: Options = {}): UserConfig {
  return {
    ...own,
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
      }),
      nitro({
        preset: "bun",
        serverEntry: "#server-options",
        virtual: {
          "#server-options": SERVER_OPTIONS,
          "#not-a-file": NOT_A_FILE,
          "#keep-files": KEEP_FILES,
        },
        compressPublicAssets: { gzip: true, brotli: true },
        ...keepsFiles(routeRules),
      }),
      react(),
      babel({ presets: [reactCompilerPreset()] }),
    ],
  };
}
