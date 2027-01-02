import { text } from "node:stream/consumers";

import { run } from "./launcher-script.ts";

const [script = "", ...up] = process.argv.slice(2);
const runner = new AbortController();
const isGone = text(process.stdin).then(() => runner.abort());
process.stdout.on("error", () => undefined);

const started = await run(script, up, runner.signal).catch(() => null);
console.log(JSON.stringify(started));
await isGone;
console.log(JSON.stringify(await run(script, ["down"])));
