import process from "node:process";

import { afterEach, vi } from "vitest";

if (process.env.JIGO_TEST !== "1") {
  console.error(
    "Tests here would use your shell's settings and .env files. Run them with: jigo test",
  );
  process.exit(1);
}

afterEach(() => {
  if (vi.isFakeTimers()) {
    const at = Date.now();
    vi.useRealTimers();
    vi.setSystemTime(at);
  }
});
