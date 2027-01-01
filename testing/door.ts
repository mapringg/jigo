import { endWithRunner } from "./end-with-runner.ts";
import { serveDoor } from "./launcher.ts";

endWithRunner();
const [origin = "", home = "", port] = process.argv.slice(2);

await serveDoor({ origin, home, port: Number(port) });
