import process from "node:process";

/** Preloaded by `bun test`. It stops a run that did not start with `jigo test`. */
if (process.env.JIGO_TEST !== "1") {
  console.error(
    "Tests here would use your shell's settings and .env files. Run them with: jigo test",
  );
  process.exit(1);
}
