import { createRequire } from "node:module";

export { default } from "./e2e.config.ts";

const runner = createRequire(import.meta.resolve("@e2e-dev/web/engine"));
Object.assign(runner("playwright-core"), { _defaultLaunchOptions: {} });
