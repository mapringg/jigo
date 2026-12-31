import { readdir } from "node:fs/promises";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import type { Plugin, UserConfig } from "vite";

import { NEVER_KEPT } from "#/lib/never-kept.ts";

const MOST_FILES = 90;
const KEEP = "public, max-age=31536000, immutable";
const NO_STORE = { "cache-control": "private, no-store" };

const rule = (address: string, value: string) =>
  `${address}\n  Cache-Control: ${value}\n`;

const headersFile = (files: readonly string[]) =>
  [
    ...files
      .filter((name) => name.startsWith("assets/"))
      .slice(0, MOST_FILES)
      .map((name) => rule(`/${name}`, KEEP)),
    rule("/*", NO_STORE["cache-control"]),
  ].join("\n");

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
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const source = headersFile(Object.keys(bundle));
      this.emitFile({ type: "asset", fileName: "_headers", source });
    },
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
    server: { ...server, headers: { ...NO_STORE, ...server.headers } },
    preview: { ...preview, headers: { ...NO_STORE, ...preview.headers } },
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
