import { readdir } from "node:fs/promises";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { runnerImport } from "vite";
import type { Plugin, UserConfig } from "vite";
import { $ZodError } from "zod/v4/core";

import { NEVER_KEPT } from "#/lib/never-kept.ts";
import { SAFE_HEADERS } from "#/lib/safe-headers.ts";

const MOST_FILES = 90;
const KEEP = "public, max-age=31536000, immutable";
const NO_STORE = "private, no-store";
const PAGE_HEADERS = { ...SAFE_HEADERS, "cache-control": NO_STORE };

const rule = (address: string, cacheControl: string) =>
  [
    address,
    `  Cache-Control: ${cacheControl}`,
    ...Object.entries(SAFE_HEADERS).map(
      ([name, value]) => `  ${name}: ${value}`,
    ),
    "",
  ].join("\n");

const headersFile = (files: readonly string[]) =>
  [
    ...files
      .filter((name) => name.startsWith("assets/"))
      .slice(0, MOST_FILES)
      .map((name) => rule(`/${name}`, KEEP)),
    rule("/*", NO_STORE),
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

const TELLS_WHY = new Set(["Error", "ReferenceError"]);

function whatIsWrong(error: unknown) {
  if (error instanceof $ZodError) {
    return error.issues
      .map((issue) => issue.path.join(".") || issue.message)
      .join(", ");
  }
  return error instanceof Error && TELLS_WHY.has(error.name)
    ? error.message
    : "its check failed";
}

const checkSettings: Plugin = {
  name: "check-settings",
  apply: "build",
  configResolved: async ({ root, env }) => {
    const folder = path.join(root, "src/lib");
    const names = await readdir(folder);
    if (names.includes("env.ts")) {
      const define = { "import.meta.env": JSON.stringify(env) };
      await runnerImport(path.join(folder, "env.ts"), { root, define }).catch(
        (error: unknown) => {
          throw new Error(
            `Missing or wrong in src/lib/env.ts: ${whatIsWrong(error)}`,
          );
        },
      );
    }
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
    ...(process.env.JIGO_RUN === "1" && { envDir: false }),
    server: { ...server, headers: { ...PAGE_HEADERS, ...server.headers } },
    preview: { ...preview, headers: { ...PAGE_HEADERS, ...preview.headers } },
    plugins: [
      checkSettings,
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
