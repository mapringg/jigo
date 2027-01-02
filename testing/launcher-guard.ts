import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { run, STUBBORN_MS } from "./launcher-script.ts";

const [script = "", ...up] = process.argv.slice(2);
const runner = new AbortController();
const isGone = text(process.stdin).then(() => runner.abort());
process.env.JIGO_TEST_RUN = crypto.randomUUID();
process.stdout.on("error", () => undefined);

const starting = run(script, up, runner.signal).catch(() => null);
const tooLate = isGone.then(async () => sleep(STUBBORN_MS + 1000, null));
console.log(JSON.stringify(await Promise.race([starting, tooLate])));
await isGone;
const stopped = await run(script, ["down"]);
process.stdout.write(`${JSON.stringify(stopped)}\n`, () => process.exit());
