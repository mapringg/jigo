import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { NitroPluginConfig } from "nitro/vite";
import type { Plugin, UserConfig } from "vite";

type StartOptions = NonNullable<Parameters<typeof tanstackStart>[0]>;

type Options = Omit<UserConfig, "base"> &
  Pick<StartOptions, "serverFns"> &
  Pick<NitroPluginConfig, "routeRules">;

const USUAL_PORT = 3000;
const MOST_PORT = 65_535;
const LONGEST_SILENCE_SECONDS = 255;
const SERVER_OPTIONS = `export default { bun: { idleTimeout: ${LONGEST_SILENCE_SECONDS} } }`;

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

function portFrom(text = "") {
  const port = text.trim() === "" ? USUAL_PORT : Number(text);
  if (!Number.isInteger(port) || port < 1 || port > MOST_PORT) {
    throw new TypeError("PORT must be a whole number from 1 to 65535");
  }
  return port;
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
        virtual: { "#server-options": SERVER_OPTIONS },
        compressPublicAssets: { gzip: true, brotli: true },
        routeRules,
      }),
      react(),
      babel({ presets: [reactCompilerPreset()] }),
    ],
  };
}
