import { readdir } from "node:fs/promises";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import type { Plugin, UserConfig } from "vite";

import { NEVER_KEPT } from "#/lib/never-kept.ts";

const HEADERS = `/assets/*
  Cache-Control: public, max-age=31536000, immutable

/*
  Cache-Control: private, no-store
`;
const NO_STORE = { headers: { "cache-control": "private, no-store" } };

const neverKept: Plugin = {
  name: "never-kept",
  transformIndexHtml: () => [
    { tag: "script", children: NEVER_KEPT, injectTo: "head-prepend" },
  ],
  configResolved: async ({ publicDir }) => {
    const names = await readdir(publicDir).catch((): string[] => []);
    if (names.includes("_headers")) {
      throw new Error("Delete public/_headers. liffConfig writes that file.");
    }
  },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "_headers", source: HEADERS });
  },
};

const reactScan: Plugin = {
  name: "react-scan",
  apply: "serve",
  enforce: "pre",
  transform: (code, id) =>
    id.endsWith("/src/main.tsx")
      ? `import "#/lib/react-scan.ts";\n${code}`
      : undefined,
};

export function liffConfig({
  plugins = [],
  server = {},
  preview = {},
  ...own
}: UserConfig = {}): UserConfig {
  return {
    ...own,
    server: { ...NO_STORE, ...server },
    preview: { ...NO_STORE, ...preview },
    plugins: [
      neverKept,
      process.env.REACT_SCAN === "1" && reactScan,
      tanstackRouter({
        target: "react",
        routesDirectory: "src/routes",
        generatedRouteTree: "src/route-tree.gen.ts",
      }),
      react(),
      tailwindcss(),
      ...plugins,
    ],
  };
}
