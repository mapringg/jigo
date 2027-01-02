import { endWithRunner } from "./end-with-runner.ts";
import { serveDoor } from "./serve-door.ts";

endWithRunner();
const [origin = "", home = "", port] = process.argv.slice(2);

await serveDoor({ origin, home, port: Number(port) });
