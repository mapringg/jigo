import path from "node:path";

import { runApp } from "../../../../../../../tools/launcher/app.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");

await runApp({
  root: ROOT,
  ports: { signedIn: 26_000 },
  services: {
    signedIn: ({ ports }) => ({
      cwd: ".",
      command: [process.execPath, "server.ts"],
      env: { PORT: ports.signedIn },
      health: "/health",
    }),
  },
});
