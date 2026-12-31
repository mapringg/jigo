import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { NitroPluginConfig } from "nitro/vite";
import type { Plugin, UserConfig } from "vite";

type StartOptions = NonNullable<Parameters<typeof tanstackStart>[0]>;

type Options = UserConfig &
  Pick<StartOptions, "serverFns"> &
  Pick<NitroPluginConfig, "routeRules">;

const USUAL_PORT = 3000;
const LONGEST_SILENCE_SECONDS = 255;
const SERVER_OPTIONS = `export default { bun: { idleTimeout: ${LONGEST_SILENCE_SECONDS} } }`;

const reactScan: Plugin = {
  name: "react-scan",
  apply: "serve",
  enforce: "pre",
  applyToEnvironment: ({ name }) => name === "client",
  transform: (code, id) =>
    id.endsWith("/src/router.tsx")
      ? `import "#/lib/react-scan.ts";\n${code}`
      : undefined,
};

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
      port: Number(process.env.PORT ?? USUAL_PORT),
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
