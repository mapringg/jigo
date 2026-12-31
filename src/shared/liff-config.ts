import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import type { Plugin, UserConfig } from "vite";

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
  ...own
}: UserConfig = {}): UserConfig {
  return {
    ...own,
    plugins: [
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
